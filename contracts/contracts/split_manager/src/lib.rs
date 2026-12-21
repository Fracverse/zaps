#![no_std]
//! Zaps Split Manager
//!
//! Registers split payments and records what each participant owes. This
//! contract only coordinates: it never holds or transfers tokens. Custody
//! belongs to a separate escrow contract, described in
//! `contracts/docs/SPLIT_PAYMENTS_ARCHITECTURE.md`.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, Address, BytesN, Env, Map, Symbol,
    Vec,
};

#[cfg(test)]
mod test;

/// Remaining TTL (ledgers) below which an entry is refreshed. ~7 days.
const TTL_THRESHOLD: u32 = 120_960;
/// TTL entries are extended to on a refresh. ~30 days.
const TTL_EXTEND_TO: u32 = 518_400;

/// Upper bound on participants, which keeps creation within resource limits.
pub const MAX_PARTICIPANTS: u32 = 50;
/// Every supported asset must use Stellar's standard precision.
pub const ASSET_DECIMALS: u32 = 7;
/// Equal shares are rounded to 0.01 of the asset, matching what the app shows.
pub const ROUNDING_UNIT: i128 = 100_000;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    AlreadyInitialized = 2,
    /// The total or a share is not positive, or the shares overflow.
    InvalidAmount = 3,
    /// The asset is not on the allowlist.
    UnsupportedAsset = 4,
    /// The address is not a token with the expected precision.
    InvalidAsset = 5,
    /// There are no participants, or more than `MAX_PARTICIPANTS`.
    InvalidParticipantCount = 6,
    DuplicateParticipant = 7,
    /// `amounts` does not fit the splitting method or participant list.
    InvalidAllocation = 8,
    /// Explicit amounts do not add up to the total.
    AllocationMismatch = 9,
    /// The deadline is not in the future.
    InvalidDeadline = 10,
    /// This split, or this creator's reference, is already registered.
    DuplicateSplit = 11,
    SplitNotFound = 12,
    ParticipantNotFound = 13,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SplitMethod {
    /// Shares are computed by the contract.
    Equal = 0,
    /// Shares are chosen by the creator.
    Custom = 1,
    /// Shares are derived off-chain from bill items.
    Itemized = 2,
}

/// Lifecycle of a split. New splits are always `Active`; the transitions are
/// defined in the architecture document.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SplitStatus {
    Active = 0,
    Funded = 1,
    Settled = 2,
    Cancelled = 3,
    Expired = 4,
}

/// Creator-supplied configuration for a new split.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SplitParams {
    /// Client-generated key, unique per creator. Resubmitting it fails, so a
    /// retried transaction cannot create a second split.
    pub reference: BytesN<32>,
    pub asset: Address,
    /// Total expense in the asset's base units.
    pub total_amount: i128,
    pub method: SplitMethod,
    pub participants: Vec<Address>,
    /// Shares in `participants` order. Must be empty for `Equal`.
    pub amounts: Vec<i128>,
    /// Unix timestamp after which contributions close, if any.
    pub deadline: Option<u64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Split {
    pub id: u64,
    pub creator: Address,
    pub reference: BytesN<32>,
    pub asset: Address,
    pub total_amount: i128,
    pub method: SplitMethod,
    pub participant_count: u32,
    pub deadline: Option<u64>,
    pub status: SplitStatus,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Allocation {
    pub participant: Address,
    pub amount: i128,
}

/// A line item in an itemized bill.  The item total is quantity multiplied by
/// unit price; participants share that total equally, with remainder units
/// assigned in participant order.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BillItem {
    pub item_id: u32,
    pub quantity: u32,
    pub unit_price: i128,
    pub participants: Vec<Address>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ChargeMethod { Equal = 0, Proportional = 1 }

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdditionalCharge {
    pub label: Symbol,
    pub amount: i128,
    pub method: ChargeMethod,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    SplitCount,
    Asset(Address),
    Split(u64),
    Allocations(u64),
    Participants(u64),
    Items(u64),
    BaseAllocations(u64),
    Charges(u64),
    /// (creator, reference) -> split id
    Reference(Address, BytesN<32>),
    /// Whether the creator has finalized the allocation configuration.
    AllocationsFinalized(u64),
}

#[contract]
pub struct SplitManagerContract;

#[contractimpl]
impl SplitManagerContract {
    // ── Administration ────────────────────────────────────────────────────

    /// Set the administrator of the asset allowlist. Callable once.
    pub fn initialize(env: Env, admin: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::SplitCount, &0u64);
        extend_instance(&env);
        Ok(())
    }

    /// Allow new splits to use `asset`. Admin only.
    pub fn add_asset(env: Env, asset: Address) -> Result<(), Error> {
        require_admin(&env)?;
        match token::Client::new(&env, &asset).try_decimals() {
            Ok(Ok(ASSET_DECIMALS)) => {}
            _ => return Err(Error::InvalidAsset),
        }
        put(&env, &DataKey::Asset(asset.clone()), &true);
        env.events()
            .publish((Symbol::new(&env, "asset_added"),), asset);
        Ok(())
    }

    /// Stop new splits from using `asset`. Existing splits are unaffected.
    /// Admin only.
    pub fn remove_asset(env: Env, asset: Address) -> Result<(), Error> {
        require_admin(&env)?;
        let key = DataKey::Asset(asset.clone());
        if !env.storage().persistent().has(&key) {
            return Err(Error::UnsupportedAsset);
        }
        env.storage().persistent().remove(&key);
        env.events()
            .publish((Symbol::new(&env, "asset_removed"),), asset);
        Ok(())
    }

    // ── Split creation ────────────────────────────────────────────────────

    /// Register a split and return its id. Requires the creator's
    /// authorization over the full configuration. Any error reverts the whole
    /// call, so a partially initialized split can never be stored.
    pub fn create_split(env: Env, creator: Address, params: SplitParams) -> Result<u64, Error> {
        let count: u64 = env
            .storage()
            .instance()
            .get(&DataKey::SplitCount)
            .ok_or(Error::NotInitialized)?;
        creator.require_auth();

        let reference_key = DataKey::Reference(creator.clone(), params.reference.clone());
        if env.storage().persistent().has(&reference_key) {
            return Err(Error::DuplicateSplit);
        }

        let allocations = validate(&env, &params)?;
        let id = count + 1;
        let split = Split {
            id,
            creator: creator.clone(),
            reference: params.reference,
            asset: params.asset,
            total_amount: params.total_amount,
            method: params.method,
            participant_count: allocations.len(),
            deadline: params.deadline,
            status: SplitStatus::Active,
            created_at: env.ledger().timestamp(),
        };
        init_split(&env, &split, &allocations)?;

        put(&env, &reference_key, &id);
        env.storage().instance().set(&DataKey::SplitCount, &id);
        extend_instance(&env);

        env.events()
            .publish((Symbol::new(&env, "split_created"), id, creator), split);
        Ok(id)
    }

    // ── Queries ───────────────────────────────────────────────────────────

    pub fn get_split(env: Env, split_id: u64) -> Result<Split, Error> {
        read(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)
    }

    /// Every participant's share, in the order the creator listed them.
    pub fn get_allocations(env: Env, split_id: u64) -> Result<Vec<Allocation>, Error> {
        read(&env, &DataKey::Allocations(split_id)).ok_or(Error::SplitNotFound)
    }

    pub fn get_allocation(env: Env, split_id: u64, participant: Address) -> Result<i128, Error> {
        Self::get_allocations(env, split_id)?
            .iter()
            .find(|a| a.participant == participant)
            .map(|a| a.amount)
            .ok_or(Error::ParticipantNotFound)
    }

    /// Look up a split by the reference its creator supplied.
    pub fn get_split_id(env: Env, creator: Address, reference: BytesN<32>) -> Result<u64, Error> {
        read(&env, &DataKey::Reference(creator, reference)).ok_or(Error::SplitNotFound)
    }

    /// Number of splits created. Ids run from 1 to this value.
    pub fn split_count(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::SplitCount)
            .unwrap_or(0)
    }

    pub fn is_asset_supported(env: Env, asset: Address) -> bool {
        env.storage().persistent().has(&DataKey::Asset(asset.clone()))
            && matches!(token::Client::new(&env, &asset).try_decimals(), Ok(Ok(ASSET_DECIMALS)))
    }

    /// Validate both allow-list membership and Stellar's canonical seven
    /// decimal precision before a split is processed.
    pub fn validate_asset(env: Env, asset: Address) -> Result<(), Error> {
        if !Self::is_asset_supported(env, asset) {
            return Err(Error::UnsupportedAsset);
        }
        Ok(())
    }

    pub fn get_admin(env: Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotInitialized)
    }

    /// Replace the manually assigned shares for a custom split.  The creator
    /// must explicitly authorize this operation and the split cannot be
    /// changed after it has been finalized.
    pub fn set_custom_allocations(
        env: Env,
        split_id: u64,
        creator: Address,
        allocations: Vec<Allocation>,
    ) -> Result<(), Error> {
        creator.require_auth();
        let split = Self::get_split(env.clone(), split_id)?;
        if split.creator != creator || split.method != SplitMethod::Custom {
            return Err(Error::InvalidAllocation);
        }
        if env
            .storage()
            .persistent()
            .get::<_, bool>(&DataKey::AllocationsFinalized(split_id))
            .unwrap_or(false)
        {
            return Err(Error::InvalidAllocation);
        }
        validate_allocation_records(&env, &split, &allocations)?;
        put(&env, &DataKey::Allocations(split_id), &allocations);
        put(&env, &DataKey::BaseAllocations(split_id), &allocations);
        Ok(())
    }

    /// Finalize a custom allocation configuration.  Finalization performs the
    /// conservation check once more so an under- or over-allocated split can
    /// never proceed to settlement.
    pub fn finalize_split(env: Env, split_id: u64, creator: Address) -> Result<(), Error> {
        creator.require_auth();
        let split = Self::get_split(env.clone(), split_id)?;
        if split.creator != creator {
            return Err(Error::InvalidAllocation);
        }
        let allocations = Self::get_allocations(env.clone(), split_id)?;
        validate_allocation_records(&env, &split, &allocations)?;
        put(&env, &DataKey::AllocationsFinalized(split_id), &true);
        Ok(())
    }

    pub fn allocations_finalized(env: Env, split_id: u64) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::AllocationsFinalized(split_id))
            .unwrap_or(false)
    }

    pub fn set_itemized_items(
        env: Env,
        split_id: u64,
        creator: Address,
        items: Vec<BillItem>,
    ) -> Result<(), Error> {
        creator.require_auth();
        let split = Self::get_split(env.clone(), split_id)?;
        if split.creator != creator || split.method != SplitMethod::Itemized || items.is_empty() {
            return Err(Error::InvalidAllocation);
        }
        let participants: Vec<Address> = read(&env, &DataKey::Participants(split_id))
            .ok_or(Error::SplitNotFound)?;
        let mut totals = Map::new(&env);
        for participant in participants.iter() {
            totals.set(participant, 0i128);
        }
        let mut bill_total = 0i128;
        let mut seen_ids: Map<u32, bool> = Map::new(&env);
        for item in items.iter() {
            if item.quantity == 0 || item.unit_price <= 0 || item.participants.is_empty()
                || seen_ids.contains_key(item.item_id)
            {
                return Err(Error::InvalidAllocation);
            }
            seen_ids.set(item.item_id, true);
            let item_total = item.unit_price.checked_mul(i128::from(item.quantity))
                .ok_or(Error::InvalidAmount)?;
            bill_total = bill_total.checked_add(item_total).ok_or(Error::InvalidAmount)?;
            let count = item.participants.len() as i128;
            let base = item_total / count;
            let remainder = item_total % count;
            let mut seen = Map::new(&env);
            for (index, participant) in item.participants.iter().enumerate() {
                if !totals.contains_key(participant.clone()) || seen.contains_key(participant.clone()) {
                    return Err(Error::InvalidAllocation);
                }
                seen.set(participant.clone(), true);
                let share = base + if (index as i128) < remainder { 1 } else { 0 };
                let current: i128 = totals.get(participant.clone()).unwrap_or(0);
                totals.set(participant, current.checked_add(share).ok_or(Error::InvalidAmount)?);
            }
        }
        if bill_total != split.total_amount {
            return Err(Error::AllocationMismatch);
        }
        let mut allocations = Vec::new(&env);
        for participant in participants.iter() {
            let amount = totals.get(participant.clone()).unwrap_or(0);
            if amount <= 0 { return Err(Error::InvalidAllocation); }
            allocations.push_back(Allocation { participant, amount });
        }
        put(&env, &DataKey::Items(split_id), &items);
        put(&env, &DataKey::Allocations(split_id), &allocations);
        put(&env, &DataKey::BaseAllocations(split_id), &allocations);
        Ok(())
    }

    pub fn get_itemized_items(env: Env, split_id: u64) -> Result<Vec<BillItem>, Error> {
        read(&env, &DataKey::Items(split_id)).ok_or(Error::SplitNotFound)
    }

    pub fn set_additional_charges(
        env: Env,
        split_id: u64,
        creator: Address,
        charges: Vec<AdditionalCharge>,
    ) -> Result<(), Error> {
        creator.require_auth();
        let split = Self::get_split(env.clone(), split_id)?;
        if split.creator != creator { return Err(Error::InvalidAllocation); }
        let base: Vec<Allocation> = read(&env, &DataKey::BaseAllocations(split_id))
            .ok_or(Error::SplitNotFound)?;
        let mut result = base.clone();
        let mut total_charges = 0i128;
        for charge in charges.iter() {
            if charge.amount <= 0 { return Err(Error::InvalidAmount); }
            total_charges = total_charges.checked_add(charge.amount).ok_or(Error::InvalidAmount)?;
            match charge.method {
                ChargeMethod::Equal => add_equal_charge(&mut result, charge.amount),
                ChargeMethod::Proportional => add_proportional_charge(&mut result, &base, charge.amount)?,
            }
        }
        let expected = split.total_amount.checked_add(total_charges).ok_or(Error::InvalidAmount)?;
        let actual: i128 = result.iter().map(|a| a.amount).sum();
        if actual != expected { return Err(Error::AllocationMismatch); }
        put(&env, &DataKey::Charges(split_id), &charges);
        put(&env, &DataKey::Allocations(split_id), &result);
        Ok(())
    }

    pub fn get_additional_charges(env: Env, split_id: u64) -> Result<Vec<AdditionalCharge>, Error> {
        read(&env, &DataKey::Charges(split_id)).ok_or(Error::SplitNotFound)
    }
}

// ── Validation ────────────────────────────────────────────────────────────

/// Check every parameter and return the resulting allocations.
fn validate(env: &Env, params: &SplitParams) -> Result<Vec<Allocation>, Error> {
    if params.total_amount <= 0 {
        return Err(Error::InvalidAmount);
    }
    if let Some(deadline) = params.deadline {
        if deadline <= env.ledger().timestamp() {
            return Err(Error::InvalidDeadline);
        }
    }
    SplitManagerContract::validate_asset(env.clone(), params.asset.clone())?;

    let count = params.participants.len();
    if count == 0 || count > MAX_PARTICIPANTS {
        return Err(Error::InvalidParticipantCount);
    }
    let mut seen: Map<Address, bool> = Map::new(env);
    for participant in params.participants.iter() {
        if seen.contains_key(participant.clone()) {
            return Err(Error::DuplicateParticipant);
        }
        seen.set(participant, true);
    }

    let amounts = match params.method {
        SplitMethod::Equal if params.amounts.is_empty() => {
            equal_shares(env, params.total_amount, count)
        }
        SplitMethod::Equal => return Err(Error::InvalidAllocation),
        SplitMethod::Custom | SplitMethod::Itemized => params.amounts.clone(),
    };
    if amounts.len() != count {
        return Err(Error::InvalidAllocation);
    }

    let mut allocated: i128 = 0;
    let mut allocations = Vec::new(env);
    for (participant, amount) in params.participants.iter().zip(amounts.iter()) {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        allocated = allocated.checked_add(amount).ok_or(Error::InvalidAmount)?;
        allocations.push_back(Allocation {
            participant,
            amount,
        });
    }
    if allocated != params.total_amount {
        return Err(Error::AllocationMismatch);
    }
    Ok(allocations)
}

fn validate_allocation_records(
    env: &Env,
    split: &Split,
    allocations: &Vec<Allocation>,
) -> Result<(), Error> {
    if allocations.len() != split.participant_count {
        return Err(Error::InvalidAllocation);
    }
    let mut total = 0i128;
    let mut seen: Map<Address, bool> = Map::new(env);
    for allocation in allocations.iter() {
        if !split_participant(env, split.id, &allocation.participant)
            || allocation.amount <= 0
            || seen.contains_key(allocation.participant.clone())
        {
            return Err(Error::InvalidAllocation);
        }
        seen.set(allocation.participant, true);
        total = total
            .checked_add(allocation.amount)
            .ok_or(Error::InvalidAmount)?;
    }
    if total != split.total_amount {
        return Err(Error::AllocationMismatch);
    }
    Ok(())
}

fn split_participant(env: &Env, split_id: u64, participant: &Address) -> bool {
    read::<Vec<Address>>(env, &DataKey::Participants(split_id))
        .map(|participants| participants.iter().any(|p| p == *participant))
        .unwrap_or(false)
}

fn add_equal_charge(allocations: &mut Vec<Allocation>, amount: i128) {
    let count = allocations.len() as i128;
    let base = amount / count;
    let remainder = amount % count;
    for (index, mut allocation) in allocations.iter().enumerate() {
        allocation.amount += base + if (index as i128) < remainder { 1 } else { 0 };
        allocations.set(index as u32, allocation);
    }
}

fn add_proportional_charge(
    allocations: &mut Vec<Allocation>,
    base: &Vec<Allocation>,
    amount: i128,
) -> Result<(), Error> {
    let total: i128 = base.iter().map(|a| a.amount).sum();
    if total <= 0 { return Err(Error::InvalidAllocation); }
    let mut assigned = 0i128;
    for (index, (allocation, original)) in allocations.iter().zip(base.iter()).enumerate() {
        let share = amount.checked_mul(original.amount).ok_or(Error::InvalidAmount)? / total;
        assigned += share;
        let mut updated = allocation;
        updated.amount += share;
        allocations.set(index as u32, updated);
    }
    let remainder = amount - assigned;
    if remainder > 0 {
        let first = allocations.get(0).ok_or(Error::InvalidAllocation)?;
        allocations.set(0, Allocation { participant: first.participant, amount: first.amount + remainder });
    }
    Ok(())
}

/// Divide `total` equally in steps of `ROUNDING_UNIT`. Leftover units go one
/// each to the earliest participants, and anything smaller than a unit goes to
/// the first, so the shares always add up to `total`.
fn equal_shares(env: &Env, total: i128, count: u32) -> Vec<i128> {
    let units = total / ROUNDING_UNIT;
    let dust = total % ROUNDING_UNIT;
    let base = units / i128::from(count);
    let extra = units % i128::from(count);

    let mut shares = Vec::new(env);
    for i in 0..i128::from(count) {
        let mut share = base * ROUNDING_UNIT;
        if i < extra {
            share += ROUNDING_UNIT;
        }
        if i == 0 {
            share += dust;
        }
        shares.push_back(share);
    }
    shares
}

// ── Storage ───────────────────────────────────────────────────────────────

/// Write a split record for the first and only time.
fn init_split(env: &Env, split: &Split, allocations: &Vec<Allocation>) -> Result<(), Error> {
    let key = DataKey::Split(split.id);
    if env.storage().persistent().has(&key) {
        return Err(Error::DuplicateSplit);
    }
    put(env, &key, split);
    put(env, &DataKey::Allocations(split.id), allocations);
    let mut participants = Vec::new(env);
    for allocation in allocations.iter() {
        participants.push_back(allocation.participant.clone());
    }
    put(env, &DataKey::Participants(split.id), &participants);
    Ok(())
}

fn require_admin(env: &Env) -> Result<(), Error> {
    let admin: Address = env
        .storage()
        .instance()
        .get(&DataKey::Admin)
        .ok_or(Error::NotInitialized)?;
    admin.require_auth();
    extend_instance(env);
    Ok(())
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn put<V>(env: &Env, key: &DataKey, value: &V)
where
    V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>,
{
    let storage = env.storage().persistent();
    storage.set(key, value);
    storage.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn read<V>(env: &Env, key: &DataKey) -> Option<V>
where
    V: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>,
{
    let storage = env.storage().persistent();
    let value = storage.get(key)?;
    storage.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
    Some(value)
}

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
    Unauthorized = 14,
    InvalidStatus = 15,
    InvalidContribution = 16,
    AlreadyRefunded = 17,
    AlreadyApproved = 18,
    ApprovalRequired = 19,
    InvalidApprovalThreshold = 20,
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
    pub collected: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ApprovalProgress {
    pub split_id: u64,
    pub operation: Symbol,
    pub approvals: u32,
    pub required: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Allocation {
    pub participant: Address,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    SplitCount,
    Asset(Address),
    Split(u64),
    Allocations(u64),
    /// (creator, reference) -> split id
    Reference(Address, BytesN<32>),
    Paid(u64, Address),
    Collected(u64),
    Refunded(u64, Address),
    Approval(u64, Symbol, Address),
    ApprovalCount(u64, Symbol),
    ApprovalThreshold(u64, Symbol),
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
            .publish((Symbol::new(&env, "AssetAdded"),), asset);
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
            .publish((Symbol::new(&env, "AssetRemoved"),), asset);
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
            collected: 0,
        };
        init_split(&env, &split, &allocations)?;

        put(&env, &reference_key, &id);
        env.storage().instance().set(&DataKey::SplitCount, &id);
        extend_instance(&env);

        env.events()
            .publish((Symbol::new(&env, "SplitCreated"), id, creator), split);
        Ok(id)
    }

    /// Record a contribution for a listed participant. The caller must be
    /// the participant; no relayer can spend another user's allocation.
    pub fn contribute(env: Env, split_id: u64, payer: Address, amount: i128) -> Result<(), Error> {
        payer.require_auth();
        let mut split = read::<Split>(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        if split.status != SplitStatus::Active || amount <= 0 {
            return Err(Error::InvalidContribution);
        }
        if split.deadline.map(|deadline| env.ledger().timestamp() > deadline).unwrap_or(false) {
            return Err(Error::InvalidStatus);
        }
        let allocation = Self::get_allocation(env.clone(), split_id, payer.clone())?;
        let paid = read::<i128>(&env, &DataKey::Paid(split_id, payer.clone())).unwrap_or(0);
        let remaining = allocation.checked_sub(paid).ok_or(Error::InvalidContribution)?;
        if amount > remaining { return Err(Error::InvalidContribution); }
        let new_paid = paid.checked_add(amount).ok_or(Error::InvalidContribution)?;
        let collected = split.collected.checked_add(amount).ok_or(Error::InvalidContribution)?;
        put(&env, &DataKey::Paid(split_id, payer.clone()), &new_paid);
        put(&env, &DataKey::Collected(split_id), &collected);
        split.collected = collected;
        if collected == split.total_amount { split.status = SplitStatus::Funded; }
        put(&env, &DataKey::Split(split_id), &split);
        let event = if split.status == SplitStatus::Funded { "EscrowFunded" } else { "PartialContributionMade" };
        env.events().publish((Symbol::new(&env, "ContributionMade"), split_id, payer.clone()), amount);
        env.events().publish((Symbol::new(&env, event), split_id, payer), amount);
        if split.status == SplitStatus::Funded {
            env.events().publish((Symbol::new(&env, "SplitCompleted"), split_id), split.total_amount);
        }
        Ok(())
    }

    /// Cancel an open split. Only its creator may cancel it.
    pub fn cancel(env: Env, split_id: u64, creator: Address) -> Result<(), Error> {
        creator.require_auth();
        let mut split = read::<Split>(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        if split.creator != creator || !matches!(split.status, SplitStatus::Active | SplitStatus::Funded) {
            return Err(Error::Unauthorized);
        }
        split.status = SplitStatus::Cancelled;
        put(&env, &DataKey::Split(split_id), &split);
        env.events().publish((Symbol::new(&env, "SplitCancelled"), split_id, creator), ());
        Ok(())
    }

    /// Mark a funded split as settled. The creator authorizes release of the
    /// escrow; the escrow contract must independently enforce custody rules.
    pub fn release(env: Env, split_id: u64, creator: Address) -> Result<(), Error> {
        creator.require_auth();
        let mut split = read::<Split>(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        if split.creator != creator || split.status != SplitStatus::Funded { return Err(Error::Unauthorized); }
        split.status = SplitStatus::Settled;
        put(&env, &DataKey::Split(split_id), &split);
        env.events().publish((Symbol::new(&env, "FundsReleased"), split_id, creator.clone()), split.total_amount);
        env.events().publish((Symbol::new(&env, "SettlementCompleted"), split_id, creator), split.total_amount);
        Ok(())
    }

    /// Configure the number of participant approvals required for an
    /// operation. A zero threshold disables multi-party approval.
    pub fn set_approval_threshold(env: Env, split_id: u64, creator: Address, operation: Symbol, required: u32) -> Result<(), Error> {
        creator.require_auth();
        let split = read::<Split>(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        if split.creator != creator || required > split.participant_count { return Err(Error::InvalidApprovalThreshold); }
        put(&env, &DataKey::ApprovalThreshold(split_id, operation), &required);
        env.events().publish((Symbol::new(&env, "ApprovalConfigured"), split_id, operation), required);
        Ok(())
    }

    /// Cast one approval for a configured operation. Only listed participants
    /// may approve, and each participant can approve once.
    pub fn approve(env: Env, split_id: u64, operation: Symbol, approver: Address) -> Result<ApprovalProgress, Error> {
        approver.require_auth();
        let split = read::<Split>(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        Self::get_allocation(env.clone(), split_id, approver.clone())?;
        let required = read::<u32>(&env, &DataKey::ApprovalThreshold(split_id, operation.clone())).unwrap_or(0);
        if required == 0 { return Err(Error::ApprovalRequired); }
        let key = DataKey::Approval(split_id, operation.clone(), approver.clone());
        if env.storage().persistent().has(&key) { return Err(Error::AlreadyApproved); }
        put(&env, &key, &true);
        let count_key = DataKey::ApprovalCount(split_id, operation.clone());
        let approvals = read::<u32>(&env, &count_key).unwrap_or(0) + 1;
        put(&env, &count_key, &approvals);
        env.events().publish((Symbol::new(&env, "ApprovalReceived"), split_id, operation, approver), approvals);
        Ok(ApprovalProgress { split_id, operation, approvals, required })
    }

    pub fn approval_progress(env: Env, split_id: u64, operation: Symbol) -> Result<ApprovalProgress, Error> {
        let split = read::<Split>(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        let required = read::<u32>(&env, &DataKey::ApprovalThreshold(split_id, operation.clone())).unwrap_or(0);
        let approvals = read::<u32>(&env, &DataKey::ApprovalCount(split_id, operation.clone())).unwrap_or(0);
        Ok(ApprovalProgress { split_id: split.id, operation, approvals, required })
    }

    /// Update allocations while preserving the total. Once contributions have
    /// started, the configured participant approvals are required.
    pub fn update_allocations(env: Env, split_id: u64, creator: Address, allocations: Vec<Allocation>) -> Result<(), Error> {
        creator.require_auth();
        let split = read::<Split>(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        if split.creator != creator || split.status != SplitStatus::Active { return Err(Error::Unauthorized); }
        if split.collected > 0 {
            let operation = Symbol::new(&env, "allocation_update");
            let required = read::<u32>(&env, &DataKey::ApprovalThreshold(split_id, operation.clone())).unwrap_or(0);
            let approvals = read::<u32>(&env, &DataKey::ApprovalCount(split_id, operation)).unwrap_or(0);
            if required == 0 || approvals < required { return Err(Error::ApprovalRequired); }
        }
        validate_replacement(&env, &split, &allocations)?;
        put(&env, &DataKey::Allocations(split_id), &allocations);
        env.events().publish((Symbol::new(&env, "AllocationUpdated"), split_id, creator), allocations);
        Ok(())
    }

    /// Transition an incomplete split to Expired after its deadline. This is
    /// deliberately permissionless so a contract cannot depend on a keeper.
    pub fn expire(env: Env, split_id: u64) -> Result<(), Error> {
        let mut split = read::<Split>(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        let deadline = split.deadline.ok_or(Error::InvalidDeadline)?;
        if env.ledger().timestamp() <= deadline || split.status != SplitStatus::Active {
            return Err(Error::InvalidStatus);
        }
        split.status = SplitStatus::Expired;
        put(&env, &DataKey::Split(split_id), &split);
        env.events().publish((Symbol::new(&env, "SplitExpired"), split_id), deadline);
        Ok(())
    }

    /// Mark a participant's contribution as refunded. The escrow contract
    /// performs the actual transfer and enforces that the manager authorized it.
    pub fn refund(env: Env, split_id: u64, payer: Address) -> Result<i128, Error> {
        let split = read::<Split>(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        if !matches!(split.status, SplitStatus::Cancelled | SplitStatus::Expired) {
            return Err(Error::InvalidStatus);
        }
        let amount = read::<i128>(&env, &DataKey::Paid(split_id, payer.clone())).unwrap_or(0);
        if amount <= 0 || env.storage().persistent().has(&DataKey::Refunded(split_id, payer.clone())) {
            return Err(Error::AlreadyRefunded);
        }
        put(&env, &DataKey::Refunded(split_id, payer.clone()), &true);
        env.events().publish((Symbol::new(&env, "RefundExecuted"), split_id, payer), amount);
        Ok(amount)
    }

    pub fn paid(env: Env, split_id: u64, payer: Address) -> i128 {
        read::<i128>(&env, &DataKey::Paid(split_id, payer)).unwrap_or(0)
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
        env.storage().persistent().has(&DataKey::Asset(asset))
    }

    pub fn get_admin(env: Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotInitialized)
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
    let asset: Option<bool> = read(env, &DataKey::Asset(params.asset.clone()));
    if asset.is_none() {
        return Err(Error::UnsupportedAsset);
    }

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

fn validate_replacement(env: &Env, split: &Split, allocations: &Vec<Allocation>) -> Result<(), Error> {
    if allocations.len() != split.participant_count { return Err(Error::InvalidAllocation); }
    let mut total = 0i128;
    let original = read::<Vec<Allocation>>(env, &DataKey::Allocations(split.id)).ok_or(Error::SplitNotFound)?;
    for replacement in allocations.iter() {
        if replacement.amount <= 0 || !original.iter().any(|item| item.participant == replacement.participant) {
            return Err(Error::InvalidAllocation);
        }
        total = total.checked_add(replacement.amount).ok_or(Error::InvalidAmount)?;
    }
    if total != split.total_amount { return Err(Error::AllocationMismatch); }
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

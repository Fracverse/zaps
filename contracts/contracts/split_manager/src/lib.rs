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
    InvalidTransition = 14,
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
    Created = 0,
    AwaitingParticipants = 1,
    Active = 2,
    PartiallyPaid = 3,
    FullyFunded = 4,
    Completed = 5,
    Cancelled = 6,
    Expired = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StatusChange {
    pub from: SplitStatus,
    pub to: SplitStatus,
    pub changed_at: u64,
    pub actor: Address,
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

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SettlementParticipant {
    pub participant: Address,
    pub allocated: i128,
    pub paid: i128,
    pub outstanding: i128,
    pub overpaid: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SettlementSummary {
    pub split_id: u64,
    pub total_allocated: i128,
    pub total_paid: i128,
    pub outstanding: i128,
    pub overpaid: i128,
    pub complete: bool,
    pub participants: Vec<SettlementParticipant>,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    SplitCount,
    Asset(Address),
    Split(u64),
    Allocations(u64),
    StatusHistory(u64),
    Paid(u64, Address),
    Collected(u64),
    /// (creator, reference) -> split id
    Reference(Address, BytesN<32>),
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
            status: SplitStatus::Created,
            created_at: env.ledger().timestamp(),
        };
        init_split(&env, &split, &allocations)?;

        // A split with a concrete participant list is immediately ready to accept
        // contributions. Keep the initial Created state in history for indexing.
        transition(&env, id, SplitStatus::Active, &creator)?;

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

    /// Return the append-only lifecycle history for indexing and audit views.
    pub fn get_status_history(env: Env, split_id: u64) -> Result<Vec<StatusChange>, Error> {
        read(&env, &DataKey::StatusHistory(split_id)).ok_or(Error::SplitNotFound)
    }

    /// Apply a creator-authorized lifecycle transition. Contributions and
    /// deadline expiry use the same transition validator internally.
    pub fn transition_status(
        env: Env,
        split_id: u64,
        next: SplitStatus,
        actor: Address,
    ) -> Result<(), Error> {
        let split = read::<Split>(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        if actor != split.creator {
            return Err(Error::ParticipantNotFound);
        }
        if next == SplitStatus::Expired
            && split.deadline.map(|deadline| env.ledger().timestamp() > deadline) != Some(true)
        {
            return Err(Error::InvalidDeadline);
        }
        actor.require_auth();
        transition(&env, split_id, next, &actor)
    }

    /// Change the contribution deadline. Only the creator may modify it, and a
    /// deadline cannot be moved into the past according to ledger time.
    pub fn update_deadline(
        env: Env,
        split_id: u64,
        creator: Address,
        deadline: Option<u64>,
    ) -> Result<(), Error> {
        let mut split: Split = read(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        if creator != split.creator {
            return Err(Error::ParticipantNotFound);
        }
        creator.require_auth();
        if let Some(value) = deadline {
            if value <= env.ledger().timestamp() {
                return Err(Error::InvalidDeadline);
            }
        }
        if matches!(split.status, SplitStatus::Completed | SplitStatus::Cancelled | SplitStatus::Expired) {
            return Err(Error::InvalidTransition);
        }
        split.deadline = deadline;
        put(&env, &DataKey::Split(split_id), &split);
        env.events().publish((Symbol::new(&env, "deadline_updated"), split_id), deadline);
        Ok(())
    }

    /// Mark a split expired once the Stellar ledger time is beyond its deadline.
    /// Expiry is permissionless so a stale split cannot remain open forever.
    pub fn expire(env: Env, split_id: u64) -> Result<(), Error> {
        let split: Split = read(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        let deadline = split.deadline.ok_or(Error::InvalidDeadline)?;
        if env.ledger().timestamp() <= deadline {
            return Err(Error::InvalidDeadline);
        }
        let actor = split.creator;
        transition(&env, split_id, SplitStatus::Expired, &actor)
    }

    /// Record a verified participant contribution. Token movement is delegated
    /// to the escrow contract; this method is the manager's accounting source
    /// of truth and can be called only by the payer.
    pub fn record_contribution(
        env: Env,
        split_id: u64,
        payer: Address,
        amount: i128,
    ) -> Result<SettlementSummary, Error> {
        let split: Split = read(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        if !matches!(split.status, SplitStatus::Active | SplitStatus::PartiallyPaid) {
            return Err(Error::InvalidTransition);
        }
        if split.deadline.map(|deadline| env.ledger().timestamp() > deadline).unwrap_or(false) {
            return Err(Error::InvalidDeadline);
        }
        if amount <= 0 || Self::get_allocation(env.clone(), split_id, payer.clone()).is_err() {
            return Err(Error::InvalidAmount);
        }
        payer.require_auth();
        let key = DataKey::Paid(split_id, payer.clone());
        let previous: i128 = read(&env, &key).unwrap_or(0);
        let paid = previous.checked_add(amount).ok_or(Error::InvalidAmount)?;
        let collected: i128 = read(&env, &DataKey::Collected(split_id)).unwrap_or(0);
        let next_collected = collected.checked_add(amount).ok_or(Error::InvalidAmount)?;
        put(&env, &key, &paid);
        put(&env, &DataKey::Collected(split_id), &next_collected);
        let next = if next_collected >= split.total_amount {
            SplitStatus::FullyFunded
        } else {
            SplitStatus::PartiallyPaid
        };
        if split.status != next {
            transition(&env, split_id, next, &payer)?;
        }
        env.events().publish((Symbol::new(&env, "contribution_recorded"), split_id, payer), amount);
        Ok(calculate(&env, split_id)?)
    }

    pub fn get_paid(env: Env, split_id: u64, participant: Address) -> Result<i128, Error> {
        if read::<Split>(&env, &DataKey::Split(split_id)).is_none() {
            return Err(Error::SplitNotFound);
        }
        Ok(read(&env, &DataKey::Paid(split_id, participant)).unwrap_or(0))
    }

    /// Calculate allocations, outstanding balances and overpayments from the
    /// verified contribution ledger without mutating state.
    pub fn calculate_settlement(env: Env, split_id: u64) -> Result<SettlementSummary, Error> {
        calculate(&env, split_id)
    }

    /// Complete a fully funded split. Anyone may submit this operation because
    /// the manager derives eligibility from immutable allocations and paid data.
    pub fn settle(env: Env, split_id: u64) -> Result<SettlementSummary, Error> {
        let split: Split = read(&env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
        let summary = calculate(&env, split_id)?;
        if !summary.complete || split.status != SplitStatus::FullyFunded {
            return Err(Error::InvalidTransition);
        }
        transition(&env, split_id, SplitStatus::Completed, &split.creator)?;
        env.events().publish((Symbol::new(&env, "settlement_completed"), split_id), summary.clone());
        Ok(summary)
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
        return Err(Error::InvalidTransition);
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
    put(env, &DataKey::StatusHistory(split.id), &Vec::<StatusChange>::new(env));
    put(env, &DataKey::Collected(split.id), &0i128);
    Ok(())
}

fn calculate(env: &Env, split_id: u64) -> Result<SettlementSummary, Error> {
    let split: Split = read(env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
    let allocations: Vec<Allocation> = read(env, &DataKey::Allocations(split_id)).ok_or(Error::SplitNotFound)?;
    let mut participants = Vec::new(env);
    let mut outstanding = 0i128;
    let mut overpaid = 0i128;
    for allocation in allocations.iter() {
        let paid: i128 = read(env, &DataKey::Paid(split_id, allocation.participant.clone())).unwrap_or(0);
        let due = allocation.amount.saturating_sub(paid);
        let excess = paid.saturating_sub(allocation.amount);
        outstanding = outstanding.saturating_add(due);
        overpaid = overpaid.saturating_add(excess);
        participants.push_back(SettlementParticipant { participant: allocation.participant, allocated: allocation.amount, paid, outstanding: due, overpaid: excess });
    }
    let total_paid: i128 = read(env, &DataKey::Collected(split_id)).unwrap_or(0);
    Ok(SettlementSummary { split_id, total_allocated: split.total_amount, total_paid, outstanding, overpaid, complete: outstanding == 0, participants })
}

fn valid_transition(from: SplitStatus, to: SplitStatus) -> bool {
    matches!((from, to),
        (SplitStatus::Created, SplitStatus::AwaitingParticipants | SplitStatus::Active | SplitStatus::Cancelled) |
        (SplitStatus::AwaitingParticipants, SplitStatus::Active | SplitStatus::Cancelled | SplitStatus::Expired) |
        (SplitStatus::Active, SplitStatus::PartiallyPaid | SplitStatus::FullyFunded | SplitStatus::Cancelled | SplitStatus::Expired) |
        (SplitStatus::PartiallyPaid, SplitStatus::FullyFunded | SplitStatus::Cancelled | SplitStatus::Expired) |
        (SplitStatus::FullyFunded, SplitStatus::Completed | SplitStatus::Cancelled))
}

fn transition(env: &Env, split_id: u64, next: SplitStatus, actor: &Address) -> Result<(), Error> {
    let mut split: Split = read(env, &DataKey::Split(split_id)).ok_or(Error::SplitNotFound)?;
    if split.status == next || !valid_transition(split.status, next) {
        return Err(Error::InvalidAllocation);
    }
    let from = split.status;
    split.status = next;
    put(env, &DataKey::Split(split_id), &split);
    let mut history: Vec<StatusChange> = read(env, &DataKey::StatusHistory(split_id)).unwrap_or(Vec::new(env));
    history.push_back(StatusChange { from, to: next, changed_at: env.ledger().timestamp(), actor: actor.clone() });
    put(env, &DataKey::StatusHistory(split_id), &history);
    env.events().publish((Symbol::new(env, "status_changed"), split_id, from, next), actor.clone());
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

#![no_std]
#![allow(unexpected_cfgs)]
//! Zaps Split Participant Registry (issue #1344)
//!
//! Registers participants for individual split payments, maintains their
//! participation status and assigned contribution amounts, and enforces
//! duplicate prevention, optional participant limits, and admin-only
//! write access.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, Address, Env, String,
    Symbol, Vec,
};

// ── Storage TTL constants ─────────────────────────────────────────────────────

/// Remaining TTL (ledgers) below which an entry is refreshed. ~7 days.
const TTL_THRESHOLD: u32 = 120_960;
/// TTL entries are extended to on a refresh. ~30 days.
const TTL_EXTEND_TO: u32 = 518_400;

// ── Instance-level storage symbols ───────────────────────────────────────────

const ADMIN_KEY: Symbol = symbol_short!("admin");
const MAX_P_KEY: Symbol = symbol_short!("max_p");
const P_CNT_KEY: Symbol = symbol_short!("p_cnt");

// ── Error codes ───────────────────────────────────────────────────────────────

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// Contract has not been initialized.
    NotInitialized = 1,
    /// Contract was already initialized.
    AlreadyInitialized = 2,
    /// Caller is not the contract admin.
    Unauthorized = 3,
    /// Participant is already registered for this split.
    DuplicateParticipant = 4,
    /// Participant limit for this split has been reached.
    ParticipantLimitReached = 5,
    /// No participant record was found for the given address.
    ParticipantNotFound = 6,
    /// Contribution amount must be greater than zero.
    InvalidAmount = 7,
}

// ── On-chain data types ───────────────────────────────────────────────────────

/// Status of a participant within a split payment.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ParticipantStatus {
    /// Registered and expected to contribute.
    Active = 0,
    /// Has fulfilled their assigned contribution.
    Paid = 1,
    /// Removed from the split after registration.
    Removed = 2,
}

/// A single participant record stored on-chain.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Participant {
    /// The participant's Stellar address.
    pub address: Address,
    /// Assigned contribution amount in the split's base asset stroops.
    pub amount: i128,
    /// Current participation status.
    pub status: ParticipantStatus,
    /// Human-readable label (username, email alias, etc.). May be empty.
    pub label: String,
}

/// Composite storage key so a single contract can serve multiple split IDs.
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    /// Participant record keyed by (split_id, participant_address).
    Participant(u64, Address),
}

// ── Contract ──────────────────────────────────────────────────────────────────

#[contract]
pub struct SplitRegistryContract;

#[contractimpl]
impl SplitRegistryContract {
    // ── Initialisation ────────────────────────────────────────────────────────

    /// Initialise the registry.  `max_participants` = 0 means unlimited.
    /// Must be called exactly once; subsequent calls return `AlreadyInitialized`.
    pub fn initialize(
        env: Env,
        admin: Address,
        max_participants: u32,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&ADMIN_KEY) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&ADMIN_KEY, &admin);
        env.storage().instance().set(&MAX_P_KEY, &max_participants);
        env.storage().instance().set(&P_CNT_KEY, &0u32);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(())
    }

    // ── Internal helpers ──────────────────────────────────────────────────────

    fn require_admin(env: &Env) -> Result<Address, Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .ok_or(Error::NotInitialized)?;
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        admin.require_auth();
        Ok(admin)
    }

    fn participant_key(split_id: u64, participant: &Address) -> DataKey {
        DataKey::Participant(split_id, participant.clone())
    }

    // ── Write methods ─────────────────────────────────────────────────────────

    /// Register `participant` for `split_id` with an assigned `amount`.
    ///
    /// - Requires admin authorisation.
    /// - Rejects duplicates within the same split.
    /// - Enforces `max_participants` when non-zero.
    /// - Emits a `participant_added` event.
    pub fn register_participant(
        env: Env,
        split_id: u64,
        participant: Address,
        amount: i128,
        label: String,
    ) -> Result<(), Error> {
        Self::require_admin(&env)?;

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let key = Self::participant_key(split_id, &participant);
        if env.storage().persistent().has(&key) {
            return Err(Error::DuplicateParticipant);
        }

        let max: u32 = env
            .storage()
            .instance()
            .get(&MAX_P_KEY)
            .unwrap_or(0u32);
        let count: u32 = env
            .storage()
            .instance()
            .get(&P_CNT_KEY)
            .unwrap_or(0u32);

        if max > 0 && count >= max {
            return Err(Error::ParticipantLimitReached);
        }

        let record = Participant {
            address: participant.clone(),
            amount,
            status: ParticipantStatus::Active,
            label,
        };

        env.storage().persistent().set(&key, &record);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        env.storage()
            .instance()
            .set(&P_CNT_KEY, &(count + 1));

        env.events().publish(
            (symbol_short!("p_added"), split_id),
            participant,
        );
        Ok(())
    }

    /// Update a participant's status.  Admin-only.  Emits `p_status_chg`.
    pub fn set_status(
        env: Env,
        split_id: u64,
        participant: Address,
        status: ParticipantStatus,
    ) -> Result<(), Error> {
        Self::require_admin(&env)?;

        let key = Self::participant_key(split_id, &participant);
        let mut record: Participant = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::ParticipantNotFound)?;

        record.status = status;
        env.storage().persistent().set(&key, &record);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);

        env.events().publish(
            (symbol_short!("p_st_chg"), split_id),
            (participant, status as u32),
        );
        Ok(())
    }

    /// Update a participant's assigned contribution amount.  Admin-only.
    pub fn set_amount(
        env: Env,
        split_id: u64,
        participant: Address,
        amount: i128,
    ) -> Result<(), Error> {
        Self::require_admin(&env)?;

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let key = Self::participant_key(split_id, &participant);
        let mut record: Participant = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::ParticipantNotFound)?;

        record.amount = amount;
        env.storage().persistent().set(&key, &record);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(())
    }

    /// Remove a participant (sets status to `Removed`).  Admin-only.
    /// Emits `p_removed`.
    pub fn remove_participant(
        env: Env,
        split_id: u64,
        participant: Address,
    ) -> Result<(), Error> {
        Self::require_admin(&env)?;

        let key = Self::participant_key(split_id, &participant);
        let mut record: Participant = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::ParticipantNotFound)?;

        record.status = ParticipantStatus::Removed;
        env.storage().persistent().set(&key, &record);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);

        env.events().publish(
            (symbol_short!("p_removed"), split_id),
            participant,
        );
        Ok(())
    }

    // ── Read methods ──────────────────────────────────────────────────────────

    /// Return the participant record for `participant` in `split_id`, or an
    /// error if no such record exists.
    pub fn get_participant(
        env: Env,
        split_id: u64,
        participant: Address,
    ) -> Result<Participant, Error> {
        let key = Self::participant_key(split_id, &participant);
        let record: Participant = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::ParticipantNotFound)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(record)
    }

    /// Return `true` when `participant` is registered (any status) for `split_id`.
    pub fn is_registered(env: Env, split_id: u64, participant: Address) -> bool {
        let key = Self::participant_key(split_id, &participant);
        env.storage().persistent().has(&key)
    }

    /// Return the total number of registered participants across all splits.
    pub fn participant_count(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&P_CNT_KEY)
            .unwrap_or(0u32)
    }

    /// Return the configured participant limit (0 = unlimited).
    pub fn max_participants(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&MAX_P_KEY)
            .unwrap_or(0u32)
    }
}

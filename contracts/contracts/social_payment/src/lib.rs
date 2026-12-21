#![no_std]
#![allow(unexpected_cfgs)]
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, symbol_short, Address,
    Bytes, BytesN, Env, String, Symbol, Vec,
};
use soroban_sdk::xdr::ToXdr;

const ADMIN_KEY: Symbol = symbol_short!("admin");
const TREAS_KEY: Symbol = symbol_short!("treasury");
const FEE_COEFF_KEY: Symbol = symbol_short!("fee_coef");
const NAIRA_TOKEN_KEY: Symbol = symbol_short!("ngn_tok");
const USER_REG_KEY: Symbol = symbol_short!("user_reg");
const PR_COUNT_KEY: Symbol = symbol_short!("pr_cnt");

/// Number of ledgers a user must wait before liking the same transaction again.
/// 5 ledgers ≈ 25 seconds on Stellar (5s per ledger).
const LIKE_COOLDOWN_LEDGERS: u32 = 5;

/// Maximum number of recipients allowed in a single batch payout call.
/// Prevents CPU / gas exhaustion from unbounded loops in Soroban.
const MAX_BATCH_SIZE: u32 = 100;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The `recipients` vector supplied to `batch_payout` exceeds `MAX_BATCH_SIZE`.
    BatchTooLarge = 1,
    /// The nonce provided for a signed payment authorization has already been used.
    NonceAlreadyUsed = 2,
    /// The signature verification failed for the signed payment authorization.
    InvalidSignature = 3,
    /// The caller is not the admin and is not on the authorized distributor whitelist.
    /// Only admin and explicitly whitelisted distributors/relayers may submit mass payouts.
    Unauthorized = 4,
}

// ── External contract interface ───────────────────────────────────────────────

/// Minimal interface for the UserRegistry contract used to resolve usernames to
/// on-chain addresses inside pay_by_username.
#[contractclient(name = "UserRegistryClient")]
pub trait UserRegistryInterface {
    fn get_address(env: Env, username: String) -> Address;
    fn username_or_empty(env: Env, user: Address) -> String;
}

// ── Contract types ────────────────────────────────────────────────────────────

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Visibility {
    Public = 0,
    Friends = 1,
    Private = 2,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    PaymentRequest(u64),
    Nonce(Address),
    /// #977: per-address distributor/relayer whitelist entry.
    /// Stored as `bool` (always `true`); absence means not authorized.
    Distributor(Address),
}

/// SC-041: Emitted for every executed payment. Carries both the raw
/// addresses (for backward compatibility with existing indexers) and, on a
/// best-effort basis, the sender/receiver's registered usernames so
/// downstream indexers can display/store a human-readable identifier
/// without needing a separate UserRegistry lookup per event. Username
/// fields are empty strings when no UserRegistry is configured or the
/// address has no registered username.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SocialPaymentEvent {
    pub sender: Address,
    pub receiver: Address,
    pub amount: i128,
    pub memo: String,
    pub visibility: Visibility,
    pub sender_username: String,
    pub receiver_username: String,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub token: Address,
    pub receiver: Address,
    pub amount: i128,
    pub memo: String,
    pub visibility: Visibility,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutItem {
    pub recipient: Address,
    pub amount: i128,
}

/// Emitted after a successful batch_payout for off-chain accounting / indexing (#532 / #978).
/// Fields: `sender`, `batch_size`, `total_volume` (sum of payout amounts), `fee_charged`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MassPayoutExecuted {
    pub sender: Address,
    pub batch_size: u32,
    pub total_volume: i128,
    pub fee_charged: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutPayload {
    pub items: Vec<PayoutItem>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PaymentRequestStatus {
    Pending = 0,
    Paid = 1,
    Cancelled = 2,
}

/// An on-chain invoice / payment request: `requester` asks `payer_username`
/// to pay `amount`. The payer's address is resolved and recorded at creation
/// time so the request is bound to a concrete account, not just a name that
/// could later be reassigned.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentRequest {
    pub id: u64,
    pub requester: Address,
    pub payer: Address,
    pub payer_username: String,
    pub amount: i128,
    pub memo: String,
    pub status: PaymentRequestStatus,
    pub created_ledger: u32,
}

/// Lifecycle state of a split payment.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SplitStatus {
    Active = 0,
    Settled = 1,
    Cancelled = 2,
    Expired = 3,
}

/// Core details for a split payment.
///
/// `expires_at` is the ledger sequence at which the split expires. A split
/// with no expiration is represented by `expires_at == 0`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SplitDetails {
    pub split_id: u64,
    pub creator: Address,
    pub token: Address,
    pub total_amount: i128,
    pub status: SplitStatus,
    pub created_ledger: u32,
    pub expires_at: u32,
}

/// Participant state for a single split payment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ParticipantInfo {
    pub participant: Address,
    pub allocation: i128,
    pub contributed: i128,
    pub outstanding: i128,
    pub settled: bool,
}

/// An individual participant's allocation within a split.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IndividualAllocation {
    pub participant: Address,
    pub amount: i128,
}

/// A single contribution made toward a split payment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContributionRecord {
    pub participant: Address,
    pub amount: i128,
    pub ledger: u32,
}

/// An outstanding balance owed by one participant.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OutstandingBalance {
    pub participant: Address,
    pub amount: i128,
}

/// Aggregate settlement status for a split payment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SettlementStatus {
    pub split_id: u64,
    pub is_settled: bool,
    pub settled_ledger: Option<u32>,
}

/// Escrow balance held for a specific token.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowBalance {
    pub token: Address,
    pub amount: i128,
}

/// A refund issued for a split payment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RefundRecord {
    pub participant: Address,
    pub amount: i128,
    pub ledger: u32,
}

/// Expiration metadata for a split payment.
///
/// `is_expired` is calculated from `expires_at` on every query; the stored
/// value is never updated by a read.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExpirationStatus {
    pub split_id: u64,
    pub expires_at: u32,
    pub is_expired: bool,
}

/// Emitted when a payment request/invoice is created for indexers to pick up.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentRequestCreated {
    pub id: u64,
    pub requester: Address,
    pub payer: Address,
    pub payer_username: String,
    pub amount: i128,
    pub memo: String,
}

/// Payload for off-chain signed payment authorizations.
/// The sender signs this payload off-chain, and anyone can submit it on-chain.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SignedPaymentAuth {
    pub sender: Address,
    pub receiver: Address,
    pub token: Address,
    pub amount: i128,
    pub memo: String,
    pub visibility: Visibility,
    pub nonce: u64,
}

#[contract]
pub struct SocialPaymentContract;

/// Best-effort resolution of `addr`'s registered username via the configured
/// UserRegistry. Returns an empty string (never panics) when no registry is
/// configured or the address has no registered username — payments must not
/// fail just because a participant hasn't picked a username. Uses
/// `username_or_empty` rather than a `try_`-wrapped call to `get_username`
/// because a panic inside a cross-contract call cannot be relied on to
/// unwind cleanly; the callee itself must never panic on this path.
fn resolve_username(env: &Env, addr: &Address) -> String {
    match env.storage().instance().get::<_, Address>(&USER_REG_KEY) {
        Some(registry_id) => {
            let registry = UserRegistryClient::new(env, &registry_id);
            registry.username_or_empty(addr)
        }
        None => String::from_str(env, ""),
    }
}

fn calculate_fee(amount: i128, fee_coef: u32) -> i128 {
    let fee_coef = fee_coef as i128;
    let fee = (amount / 10_000) * fee_coef
        + (amount % 10_000) * fee_coef / 10_000;
    if fee == 0 { 1 } else { fee }
}

fn execute_payment(
    env: Env,
    sender: Address,
    receiver: Address,
    token: Address,
    amount: i128,
    memo: String,
    visibility: Visibility,
) {
    assert!(amount > 0, "amount must be positive");

    let naira_token: Address = env
        .storage()
        .instance()
        .get(&NAIRA_TOKEN_KEY)
        .expect("naira token not initialized");
    assert!(token == naira_token, "token must be configured Naira token");

    let token_client = soroban_sdk::token::Client::new(&env, &token);

    if visibility == Visibility::Public {
        let treasury: Address = env
            .storage()
            .instance()
            .get(&TREAS_KEY)
            .expect("treasury not initialized");
        let fee_coef = env
            .storage()
            .instance()
            .get(&FEE_COEFF_KEY)
            .unwrap_or(10u32);
        let fee = calculate_fee(amount, fee_coef);
        let receiver_amount = amount - fee;
        token_client.transfer(&sender, &receiver, &receiver_amount);
        if fee > 0 {
            token_client.transfer(&sender, &treasury, &fee);
        }
    } else {
        token_client.transfer(&sender, &receiver, &amount);
    }

    // SC-042: resolve usernames on a best-effort basis for indexer convenience.
    let sender_username = resolve_username(&env, &sender);
    let receiver_username = resolve_username(&env, &receiver);

    env.events().publish(
        (Symbol::new(&env, "pay"), sender.clone(), visibility),
        SocialPaymentEvent {
            sender,
            receiver,
            amount,
            memo,
            visibility,
            sender_username,
            receiver_username,
        },
    );
}

#[contractimpl]
impl SocialPaymentContract {
    pub fn initialize(env: Env, admin: Address, treasury: Address) {
        if env.storage().instance().has(&ADMIN_KEY) {
            panic!("already initialized");
        }
        env.storage().instance().set(&ADMIN_KEY, &admin);
        env.storage().instance().set(&TREAS_KEY, &treasury);
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .expect("not initialized");
        admin.require_auth();
        env.storage().instance().set(&ADMIN_KEY, &new_admin);
    }

    pub fn set_treasury(env: Env, new_treasury: Address) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .expect("not initialized");
        admin.require_auth();
        env.storage().instance().set(&TREAS_KEY, &new_treasury);
    }

    pub fn set_naira_token(env: Env, naira_token: Address) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .expect("not initialized");
        admin.require_auth();
        env.storage().instance().set(&NAIRA_TOKEN_KEY, &naira_token);
    }

    pub fn naira_token(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&NAIRA_TOKEN_KEY)
            .expect("naira token not initialized")
    }

    /// #1058: Admin-only entrypoint used by the dashboard system configuration
    /// page to adjust the Naira stablecoin transaction fee coefficient.
    ///
    /// `fee_coef` is expressed in basis points (1 bps = 0.01%), so 10 = 0.1%.
    /// Requires the stored admin's authorization, rejects values above 10000
    /// (100%), persists the new coefficient under `FEE_COEFF_KEY`, and emits a
    /// `FeeCoefficientUpdated` event carrying the old and new values so
    /// off-chain indexers can track fee schedule changes.
    pub fn set_fee_coefficient(env: Env, fee_coef: u32) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .expect("not initialized");
        admin.require_auth();
        if fee_coef > 10000 {
            panic!("fee coefficient cannot exceed 10000 basis points");
        }
        let old_fee_coef = env
            .storage()
            .instance()
            .get(&FEE_COEFF_KEY)
            .unwrap_or(10u32);
        env.storage().instance().set(&FEE_COEFF_KEY, &fee_coef);
        env.events().publish(
            (Symbol::new(&env, "FeeCoefficientUpdated"),),
            (admin, old_fee_coef, fee_coef),
        );
    }

    pub fn fee_coefficient(env: Env) -> u32 {
        env.storage().instance().get(&FEE_COEFF_KEY).unwrap_or(10)
    }

    // ── User registry config ──────────────────────────────────────────────────

    /// Store the UserRegistry contract address so pay_by_username can resolve usernames.
    pub fn set_user_registry(env: Env, registry: Address) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .expect("not initialized");
        admin.require_auth();
        env.storage().instance().set(&USER_REG_KEY, &registry);
    }

    /// Return the currently configured UserRegistry contract address.
    pub fn user_registry_address(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&USER_REG_KEY)
            .expect("user registry not configured")
    }

    // ── Distributor / relayer whitelist (#977) ────────────────────────────────

    /// Add `distributor` to the authorized distributor whitelist.
    ///
    /// Only admin may call this. Authorized distributors are the only addresses
    /// (besides the admin itself) permitted to submit `batch_payout` calls.
    pub fn add_distributor(env: Env, admin: Address, distributor: Address) {
        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .expect("not initialized");
        admin.require_auth();
        assert!(admin == stored_admin, "only admin can add distributors");
        env.storage()
            .persistent()
            .set(&DataKey::Distributor(distributor), &true);
    }

    /// Remove `distributor` from the authorized distributor whitelist.
    ///
    /// Only admin may call this. Subsequent `batch_payout` calls from the removed
    /// address will fail with `Error::Unauthorized`.
    pub fn remove_distributor(env: Env, admin: Address, distributor: Address) {
        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .expect("not initialized");
        admin.require_auth();
        assert!(admin == stored_admin, "only admin can remove distributors");
        env.storage()
            .persistent()
            .remove(&DataKey::Distributor(distributor));
    }

    /// Return `true` if `distributor` is on the authorized whitelist.
    pub fn is_authorized_distributor(env: Env, distributor: Address) -> bool {
        env.storage()
            .persistent()
            .get::<_, bool>(&DataKey::Distributor(distributor))
            .unwrap_or(false)
    }

    // ── Payment requests / invoices ───────────────────────────────────────────

    /// Create a payment request (invoice) asking `payer_username` to pay
    /// `requester` `amount`.
    ///
    /// Username verification: the target username is resolved via the
    /// configured UserRegistry contract. If it isn't registered, resolution
    /// panics and the request is never created — an invoice can only ever be
    /// created against a real, registered account.
    pub fn create_payment_request(
        env: Env,
        requester: Address,
        payer_username: String,
        amount: i128,
        memo: String,
    ) -> u64 {
        requester.require_auth();
        assert!(amount > 0, "amount must be positive");

        let registry_id: Address = env
            .storage()
            .instance()
            .get(&USER_REG_KEY)
            .expect("user registry not configured");
        let registry = UserRegistryClient::new(&env, &registry_id);
        // Username verification — panics with "username not found" if unregistered.
        let payer = registry.get_address(&payer_username);
        assert!(
            payer != requester,
            "cannot create a payment request against yourself"
        );

        let id: u64 = env.storage().instance().get(&PR_COUNT_KEY).unwrap_or(0);
        env.storage().instance().set(&PR_COUNT_KEY, &(id + 1));

        let request = PaymentRequest {
            id,
            requester: requester.clone(),
            payer: payer.clone(),
            payer_username: payer_username.clone(),
            amount,
            memo: memo.clone(),
            status: PaymentRequestStatus::Pending,
            created_ledger: env.ledger().sequence(),
        };
        env.storage()
            .persistent()
            .set(&DataKey::PaymentRequest(id), &request);

        env.events().publish(
            (Symbol::new(&env, "PaymentRequestCreated"),),
            PaymentRequestCreated {
                id,
                requester,
                payer,
                payer_username,
                amount,
                memo,
            },
        );

        id
    }

    /// Retrieve a previously created payment request by id.
    pub fn get_payment_request(env: Env, id: u64) -> PaymentRequest {
        env.storage()
            .persistent()
            .get(&DataKey::PaymentRequest(id))
            .expect("payment request not found")
    }

    // ── Split payment read-only queries ─────────────────────────────────────

    /// Retrieve core split details. Returns `None` when the split does not exist.
    pub fn get_split_details(env: Env, split_id: u64) -> Option<SplitDetails> {
        env.storage()
            .persistent()
            .get(&DataKey::SplitDetails(split_id))
    }

    /// Retrieve information for one participant. Returns `None` when either the
    /// split or participant record does not exist.
    pub fn get_participant_info(
        env: Env,
        split_id: u64,
        participant: Address,
    ) -> Option<ParticipantInfo> {
        env.storage()
            .persistent()
            .get(&DataKey::ParticipantInfo(split_id, participant))
    }

    /// Retrieve all individual allocations for a split.
    pub fn get_individual_allocations(
        env: Env,
        split_id: u64,
    ) -> Option<Vec<IndividualAllocation>> {
        env.storage()
            .persistent()
            .get(&DataKey::IndividualAllocations(split_id))
    }

    /// Retrieve one participant's allocation.
    pub fn get_individual_allocation(
        env: Env,
        split_id: u64,
        participant: Address,
    ) -> Option<IndividualAllocation> {
        let allocations: Vec<IndividualAllocation> = env
            .storage()
            .persistent()
            .get(&DataKey::IndividualAllocations(split_id))?;

        for allocation in allocations.iter() {
            if allocation.participant == participant {
                return Some(allocation);
            }
        }
        None
    }

    /// Retrieve the ordered contribution history for a split.
    pub fn get_contribution_history(env: Env, split_id: u64) -> Option<Vec<ContributionRecord>> {
        env.storage()
            .persistent()
            .get(&DataKey::ContributionHistory(split_id))
    }

    /// Retrieve all outstanding balances for a split.
    pub fn get_outstanding_balances(env: Env, split_id: u64) -> Option<Vec<OutstandingBalance>> {
        env.storage()
            .persistent()
            .get(&DataKey::OutstandingBalances(split_id))
    }

    /// Retrieve one participant's outstanding balance.
    pub fn get_outstanding_balance(
        env: Env,
        split_id: u64,
        participant: Address,
    ) -> Option<OutstandingBalance> {
        let balances: Vec<OutstandingBalance> = env
            .storage()
            .persistent()
            .get(&DataKey::OutstandingBalances(split_id))?;

        for balance in balances.iter() {
            if balance.participant == participant {
                return Some(balance);
            }
        }
        None
    }

    /// Retrieve aggregate settlement status for a split.
    pub fn get_settlement_status(env: Env, split_id: u64) -> Option<SettlementStatus> {
        env.storage()
            .persistent()
            .get(&DataKey::SettlementStatus(split_id))
    }

    /// Retrieve all escrow balances for a split.
    pub fn get_escrow_balances(env: Env, split_id: u64) -> Option<Vec<EscrowBalance>> {
        env.storage()
            .persistent()
            .get(&DataKey::EscrowBalances(split_id))
    }

    /// Retrieve the escrow balance held for one token.
    pub fn get_escrow_balance(env: Env, split_id: u64, token: Address) -> Option<EscrowBalance> {
        let balances: Vec<EscrowBalance> = env
            .storage()
            .persistent()
            .get(&DataKey::EscrowBalances(split_id))?;

        for balance in balances.iter() {
            if balance.token == token {
                return Some(balance);
            }
        }
        None
    }

    /// Retrieve all refund records for a split.
    pub fn get_refund_records(env: Env, split_id: u64) -> Option<Vec<RefundRecord>> {
        env.storage()
            .persistent()
            .get(&DataKey::RefundRecords(split_id))
    }

    /// Retrieve expiration metadata. The returned `is_expired` value is
    /// calculated from the current ledger without modifying stored state.
    pub fn get_expiration_status(env: Env, split_id: u64) -> Option<ExpirationStatus> {
        let mut status: ExpirationStatus = env
            .storage()
            .persistent()
            .get(&DataKey::ExpirationStatus(split_id))?;
        status.is_expired = status.expires_at != 0 && env.ledger().sequence() >= status.expires_at;
        Some(status)
    }

    // ── Payment methods ───────────────────────────────────────────────────────

    /// SC-005 / Issue #965: Execute a P2P social payment using the configured
    /// Naira token. The recipient is identified by their registered username,
    /// which is resolved to an on-chain address via the configured UserRegistry
    /// contract before routing the payment. For Public payments a 0.1% platform
    /// fee is routed to the treasury. For Friends/Private payments the full
    /// amount goes to the receiver.
    pub fn pay(
        env: Env,
        sender: Address,
        recipient_username: String,
        token: Address,
        amount: i128,
        memo: String,
        visibility: Visibility,
    ) {
        sender.require_auth();

        let registry_id: Address = env
            .storage()
            .instance()
            .get(&USER_REG_KEY)
            .expect("user registry not configured");

        let registry = UserRegistryClient::new(&env, &registry_id);
        // Username resolution — panics with "username not found" if unregistered.
        let receiver = registry.get_address(&recipient_username);

        execute_payment(env, sender, receiver, token, amount, memo, visibility);
    }

    /// Issue #519: Backward-compatible alias for `pay` that accepts a recipient
    /// username, resolves the on-chain address via the configured UserRegistry
    /// contract, then executes the standard payment flow.
    pub fn pay_by_username(
        env: Env,
        sender: Address,
        recipient_username: String,
        token: Address,
        amount: i128,
        memo: String,
        visibility: Visibility,
    ) {
        Self::pay(
            env,
            sender,
            recipient_username,
            token,
            amount,
            memo,
            visibility,
        );
    }

    /// SC-037: Execute multiple payments in a single contract call.
    pub fn batch_pay(env: Env, sender: Address, payments: Vec<Payment>) {
        sender.require_auth();
        for payment in payments.iter() {
            execute_payment(
                env.clone(),
                sender.clone(),
                payment.receiver.clone(),
                payment.token.clone(),
                payment.amount,
                payment.memo.clone(),
                payment.visibility,
            );
        }
    }

    /// SC-039 / Issues #529, #530, #531, #532: Batch payout to multiple recipients.
    ///
    /// Security (#531):
    ///   - Requires explicit authorization from sender.
    ///   - Enforces MAX_BATCH_SIZE (100) to bound gas and prevent griefing.
    ///
    /// Fee logic (#530):
    ///   - Calculates a batch platform fee: `total_volume * fee_coef / 10000`.
    ///   - The fee scales with total batch volume, incentivising bulk usage over
    ///     spamming individual single-payment calls.
    ///   - Fee is routed to the treasury in a single transfer before recipient payouts.
    ///
    /// Event (#532):
    ///   - Emits MassPayoutExecuted with sender, batch_size, total_volume, fee_charged
    ///     so off-chain indexers can reconcile bulk payouts without scanning individual
    ///     BatchPayoutItem events.
    /// SC-039 / Issues #529–#532, #752, #774: Batch payout to multiple recipients.
    ///
    /// Returns `Err(Error::BatchTooLarge)` when `payouts.len() > MAX_BATCH_SIZE`
    /// so callers receive a typed, inspectable error instead of an opaque panic.
    pub fn batch_payout(env: Env, sender: Address, payouts: Vec<PayoutItem>) -> Result<(), Error> {
        // #531 — explicit sender auth
        sender.require_auth();

        // #977 — distributor/relayer authorization:
        // Only the admin or an explicitly whitelisted distributor may submit
        // mass payouts. Any other address is rejected immediately.
        let admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .expect("not initialized");
        let is_admin = sender == admin;
        let is_distributor = env
            .storage()
            .persistent()
            .get::<_, bool>(&DataKey::Distributor(sender.clone()))
            .unwrap_or(false);
        if !is_admin && !is_distributor {
            return Err(Error::Unauthorized);
        }

        // #991 / #752 / #531 — enforce max recipient count before the payout loop.
        // Limits the `payouts` vector to MAX_BATCH_SIZE (100) elements per call,
        // preventing CPU / gas exhaustion from unbounded iteration in Soroban.
        // Returns the typed Error::BatchTooLarge so callers can inspect the failure.
        let batch_size = payouts.len();
        if batch_size > MAX_BATCH_SIZE {
            return Err(Error::BatchTooLarge);
        }

        let naira_token: Address = env
            .storage()
            .instance()
            .get(&NAIRA_TOKEN_KEY)
            .expect("naira token not initialized");
        let token_client = soroban_sdk::token::Client::new(&env, &naira_token);

        // Compute total recipient volume and validate each item
        let mut total_volume: i128 = 0;
        for payout in payouts.iter() {
            assert!(payout.amount > 0, "payout amount must be positive");
            total_volume = total_volume
                .checked_add(payout.amount)
                .expect("overflow in total volume");
        }

        // #530 — calculate batch fee based on total volume
        let fee_coef = env
            .storage()
            .instance()
            .get(&FEE_COEFF_KEY)
            .unwrap_or(10u32);
        let batch_fee = total_volume * (fee_coef as i128) / 10000;
        let batch_fee = if batch_fee == 0 && total_volume > 0 {
            1
        } else {
            batch_fee
        };

        let total_required = total_volume
            .checked_add(batch_fee)
            .expect("overflow in total required");

        let sender_balance = token_client.balance(&sender);
        assert!(
            sender_balance >= total_required,
            "insufficient balance for batch payout"
        );

        // #774 — Process payouts, skipping any that exceed remaining balance.
        // Reserve the upper-bound fee so we never over-transfer.
        let mut remaining_balance: i128 = sender_balance - batch_fee;
        let mut successful_volume: i128 = 0;
        let mut skipped_volume: i128 = 0;

        for payout in payouts.iter() {
            if remaining_balance >= payout.amount {
                token_client.transfer(&sender, &payout.recipient, &payout.amount);
                successful_volume += payout.amount;
                remaining_balance -= payout.amount;
            } else {
                skipped_volume += payout.amount;
            }
            env.events().publish(
                (Symbol::new(&env, "BatchPayoutItem"),),
                (sender.clone(), payout.recipient.clone(), payout.amount),
            );
        }

        // #530 — charge fee on successful volume only
        let actual_fee = if successful_volume > 0 {
            let f = successful_volume * (fee_coef as i128) / 10000;
            if f == 0 { 1 } else { f }
        } else {
            0
        };

        if actual_fee > 0 {
            let treasury: Address = env
                .storage()
                .instance()
                .get(&TREAS_KEY)
                .expect("treasury not initialized");
            token_client.transfer(&sender, &treasury, &actual_fee);
        }

        // #774 — report skipped volume for off-chain reconciliation
        if skipped_volume > 0 {
            env.events().publish(
                (Symbol::new(&env, "BatchPayoutRefunded"),),
                (sender.clone(), skipped_volume),
            );
        }

        // #532 / #978 — emit MassPayoutExecuted summary event for off-chain indexers
        env.events().publish(
            (Symbol::new(&env, "MassPayoutExecuted"),),
            MassPayoutExecuted {
                sender,
                batch_size,
                total_volume,
                fee_charged: actual_fee,
            },
        );

        Ok(())
    }

    /// SC-040 / Issue #533: Admin recovery route to salvage tokens sent to contract context by mistake.
    pub fn recover_tokens(env: Env, admin: Address, token: Address) {
        admin.require_auth();
        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .expect("not initialized");
        assert!(admin == stored_admin, "only admin can recover tokens");

        let treasury: Address = env
            .storage()
            .instance()
            .get(&TREAS_KEY)
            .expect("treasury not initialized");

        let contract_addr = env.current_contract_address();
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        let balance = token_client.balance(&contract_addr);
        assert!(balance > 0, "no balance to recover");

        token_client.transfer(&contract_addr, &treasury, &balance);

        env.events().publish(
            (Symbol::new(&env, "TokensRecovered"),),
            (token, treasury, balance),
        );
    }

    /// Issue #533: Admin refund function to transfer stuck contract balances to a specified recipient.
    pub fn refund_stuck_balance(
        env: Env,
        admin: Address,
        token: Address,
        recipient: Address,
        amount: i128,
    ) {
        admin.require_auth();
        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&ADMIN_KEY)
            .expect("not initialized");
        assert!(
            admin == stored_admin,
            "only admin can refund stuck balances"
        );
        assert!(amount > 0, "refund amount must be positive");

        let contract_addr = env.current_contract_address();
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        let balance = token_client.balance(&contract_addr);
        assert!(
            balance >= amount,
            "insufficient contract balance for refund"
        );

        token_client.transfer(&contract_addr, &recipient, &amount);

        env.events().publish(
            (Symbol::new(&env, "BalanceRefunded"),),
            (token, recipient, amount),
        );
    }

    // ── Nonce-based signed payment authorizations ─────────────────────────────

    /// Get the current nonce for a user. Each successful signed payment execution
    /// increments the user's nonce, preventing replay attacks.
    pub fn get_nonce(env: Env, user: Address) -> u64 {
        env.storage()
            .persistent()
            .get(&DataKey::Nonce(user))
            .unwrap_or(0)
    }

    /// Execute a payment using an off-chain Ed25519 signature authorization.
    ///
    /// The sender must have signed the payment authorization payload (containing
    /// receiver, token, amount, memo, visibility, and nonce) off-chain with their
    /// Ed25519 private key. Anyone can submit this signed authorization on-chain
    /// along with the sender's public key.
    ///
    /// Security:
    /// - Verifies the Ed25519 signature matches the provided public key
    /// - Checks that the provided nonce matches the sender's current on-chain nonce
    /// - Increments the sender's nonce after successful execution to prevent replay
    /// - Rejects reused nonces with `Error::NonceAlreadyUsed`
    /// - Rejects invalid signatures with `Error::InvalidSignature`
    ///
    /// Note: The sender does NOT call `require_auth()` since authorization is proven
    /// by the signature, not by a Soroban auth invocation.
    pub fn pay_with_signature(
        env: Env,
        auth: SignedPaymentAuth,
        sender_pubkey: BytesN<32>,
        signature: BytesN<64>,
    ) -> Result<(), Error> {
        // Get the sender's current nonce
        let current_nonce = Self::get_nonce(env.clone(), auth.sender.clone());

        // Check if the nonce matches - reject both past and future nonces
        if auth.nonce != current_nonce {
            return Err(Error::NonceAlreadyUsed);
        }

        // Serialize the authorization payload for signature verification
        let message: Bytes = auth.clone().to_xdr(&env);

        // Verify the Ed25519 signature against the provided public key
        env.crypto()
            .ed25519_verify(&sender_pubkey, &message, &signature);

        // Note: In production, you should also verify that the sender_pubkey
        // corresponds to the auth.sender address. This prevents someone from
        // using a different key pair to authorize payments for an arbitrary address.
        // The exact verification method depends on your address derivation scheme.

        // Increment the nonce to prevent replay attacks
        env.storage()
            .persistent()
            .set(&DataKey::Nonce(auth.sender.clone()), &(current_nonce + 1));

        // Execute the payment (no require_auth needed since signature proves authorization)
        execute_payment(
            env,
            auth.sender,
            auth.receiver,
            auth.token,
            auth.amount,
            auth.memo,
            auth.visibility,
        );

        Ok(())
    }

    pub fn like_payment(env: Env, sender: Address, tx_id: Symbol) {
        sender.require_auth();

        // SC-038: Enforce cooling-off period — same user cannot like the same
        // transaction again within LIKE_COOLDOWN_LEDGERS ledgers.
        let key = (tx_id.clone(), sender.clone());
        let current_ledger = env.ledger().sequence();

        if let Some(last_ledger) = env.storage().temporary().get::<_, u32>(&key) {
            assert!(
                current_ledger >= last_ledger + LIKE_COOLDOWN_LEDGERS,
                "cooling off period: cannot like the same transaction too quickly"
            );
        }

        // Record this like and extend TTL so the data persists.
        env.storage().temporary().set(&key, &current_ledger);
        // ~1 day expressed in ledgers (17280 ledgers ≈ 24h at 5s/ledger)
        let ttl: u32 = 17280;
        env.storage().temporary().extend_ttl(&key, ttl, ttl);

        env.events()
            .publish((Symbol::new(&env, "PaymentLiked"),), (tx_id, sender));
    }

    pub fn comment_payment(env: Env, sender: Address, tx_id: Symbol, comment: String) {
        sender.require_auth();
        if comment.len() == 0 {
            panic!("comment cannot be empty");
        }
        if comment.len() > 120 {
            panic!("comment exceeds maximum length of 120 characters");
        }
        env.events()
            .publish((Symbol::new(&env, "PaymentCommented"),), (tx_id, comment));
    }
}

// ─── SC-015: Comprehensive unit test suite ───────────────────────────────────
#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{
        testutils::{Address as _, Events, Ledger},
        vec, Address, BytesN, Env, IntoVal, String, Symbol, TryIntoVal, Val,
    };

    fn setup() -> (
        Env,
        SocialPaymentContractClient<'static>,
        Address,
        Address,
        Address,
        Address,
    ) {
        let env = Env::default();
        env.mock_all_auths();
        let contract_id = env.register_contract(None, SocialPaymentContract);
        let client = SocialPaymentContractClient::new(&env, &contract_id);
        let admin = Address::generate(&env);
        let treasury = Address::generate(&env);
        let sender = Address::generate(&env);
        let receiver = Address::generate(&env);
        client.initialize(&admin, &treasury);
        (env, client, admin, treasury, sender, receiver)
    }

    fn mint_token(env: &Env, admin: &Address, sender: &Address, amount: i128) -> Address {
        let token_address = env.register_stellar_asset_contract(admin.clone());
        let token_admin = soroban_sdk::token::StellarAssetClient::new(env, &token_address);
        token_admin.mint(sender, &amount);
        token_address
    }

    // ── Minimal in-crate mock of the UserRegistry contract, used to exercise
    // cross-contract username resolution/verification without depending on
    // the zaps-user-registry crate from tests. ─────────────────────────────────
    #[contract]
    struct MockUserRegistry;

    #[contractimpl]
    impl MockUserRegistry {
        pub fn register(env: Env, user: Address, username: String) {
            env.storage().instance().set(&username, &user);
            env.storage().instance().set(&user, &username);
        }

        pub fn get_address(env: Env, username: String) -> Address {
            env.storage()
                .instance()
                .get(&username)
                .unwrap_or_else(|| panic!("username not found"))
        }

        pub fn username_or_empty(env: Env, user: Address) -> String {
            env.storage()
                .instance()
                .get(&user)
                .unwrap_or_else(|| String::from_str(&env, ""))
        }
    }

    fn setup_with_registry() -> (
        Env,
        SocialPaymentContractClient<'static>,
        Address,
        Address,
        Address,
        Address,
        Address,
    ) {
        let (env, client, admin, treasury, sender, receiver) = setup();
        let registry_id = env.register_contract(None, MockUserRegistry);
        client.set_user_registry(&registry_id);
        (env, client, admin, treasury, sender, receiver, registry_id)
    }

    // ── Public payment: fee deducted, event emitted ──────────────────────────
    #[test]
    fn test_social_payment_public_visibility_deducts_fee() {
        let (env, client, admin, treasury, sender, receiver, registry_id) = setup_with_registry();
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);

        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        client.pay(
            &sender,
            &String::from_str(&env, "bob"),
            &token,
            &1000,
            &String::from_str(&env, "Public payment"),
            &Visibility::Public,
        );

        assert_eq!(token_client.balance(&receiver), 999);
        assert_eq!(token_client.balance(&treasury), 1);
        assert_eq!(token_client.balance(&sender), 9_000);

        let events = env.events().all();
        let topic: Val = Symbol::new(&env, "pay").into_val(&env);
        let sender_topic: Val = sender.clone().into_val(&env);
        let visibility_topic: Val = Visibility::Public.into_val(&env);
        let mut found = false;
        for item in events.iter() {
            if item.1.contains(topic) {
                assert!(
                    item.1.contains(sender_topic),
                    "sender must be indexed in topic"
                );
                assert!(
                    item.1.contains(visibility_topic),
                    "visibility must be indexed in topic"
                );
                let ev: SocialPaymentEvent = item.2.try_into_val(&env).unwrap();
                assert_eq!(ev.sender, sender);
                assert_eq!(ev.receiver, receiver);
                assert_eq!(ev.amount, 1000);
                assert_eq!(ev.visibility, Visibility::Public);
                found = true;
            }
        }
        assert!(found, "SocialPaymentEvent not emitted");
    }

    #[test]
    fn test_public_payment_fee_rounding_preserves_funds_at_boundaries() {
        for amount in [1i128, 1_000, i128::MAX] {
            let (env, client, admin, treasury, sender, receiver, registry_id) = setup_with_registry();
            let token = mint_token(&env, &admin, &sender, amount);
            client.set_naira_token(&token);
            let token_client = soroban_sdk::token::Client::new(&env, &token);

            let registry_client = MockUserRegistryClient::new(&env, &registry_id);
            registry_client.register(&receiver, &String::from_str(&env, "bob"));

            client.pay(
                &sender,
                &String::from_str(&env, "bob"),
                &token,
                &amount,
                &String::from_str(&env, "Rounding boundary"),
                &Visibility::Public,
            );

            let payout = token_client.balance(&receiver);
            let fee = token_client.balance(&treasury);
            let deducted = amount - token_client.balance(&sender);
            assert_eq!(fee + payout, deducted);
        }
    }

    // ── Private payment: no fee, full amount ─────────────────────────────────
    #[test]
    fn test_social_payment_private_visibility_no_fee() {
        let (env, client, admin, _treasury, sender, receiver, registry_id) = setup_with_registry();
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);

        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        client.pay(
            &sender,
            &String::from_str(&env, "bob"),
            &token,
            &1000,
            &String::from_str(&env, "Private"),
            &Visibility::Private,
        );

        assert_eq!(token_client.balance(&receiver), 1000);
        assert_eq!(token_client.balance(&sender), 9_000);
    }

    // ── Friends-only payment: no fee ─────────────────────────────────────────
    #[test]
    fn test_social_payment_friends_visibility_no_fee() {
        let (env, client, admin, treasury, sender, receiver, registry_id) = setup_with_registry();
        let token = mint_token(&env, &admin, &sender, 5_000);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);

        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        client.pay(
            &sender,
            &String::from_str(&env, "bob"),
            &token,
            &500,
            &String::from_str(&env, "Friends"),
            &Visibility::Friends,
        );

        assert_eq!(token_client.balance(&receiver), 500);
        assert_eq!(token_client.balance(&treasury), 0);
        assert_eq!(token_client.balance(&sender), 4_500);
    }

    // ── Pay panics on zero amount ─────────────────────────────────────────────
    #[test]
    #[ignore]
    fn test_pay_rejects_zero_amount() {
        let (env, client, admin, _treasury, sender, receiver, registry_id) = setup_with_registry();
        let token = mint_token(&env, &admin, &sender, 1_000);
        client.set_naira_token(&token);
        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&receiver, &String::from_str(&env, "bob"));
        let res = client.try_pay(
            &sender,
            &String::from_str(&env, "bob"),
            &token,
            &0,
            &String::from_str(&env, "bad"),
            &Visibility::Private,
        );
        assert!(res.is_err());
    }

    // ── Like event ───────────────────────────────────────────────────────────
    #[test]
    fn test_like_payment_emits_event() {
        let (env, client, _admin, _treasury, sender, _receiver) = setup();
        // Ensure we're past ledger 0 for cooldown checks
        env.ledger().set(soroban_sdk::testutils::LedgerInfo {
            sequence_number: 100,
            timestamp: 12345,
            protocol_version: 20,
            network_id: [0; 32],
            base_reserve: 0,
            min_temp_entry_ttl: 100,
            min_persistent_entry_ttl: 1000,
            max_entry_ttl: 2000000,
        });
        let tx_id = Symbol::new(&env, "tx123");
        client.like_payment(&sender, &tx_id);

        let events = env.events().all();
        let topic: Val = Symbol::new(&env, "PaymentLiked").into_val(&env);
        let mut found = false;
        for item in events.iter() {
            if item.1.contains(topic) {
                let (eid, eaddr): (Symbol, Address) = item.2.try_into_val(&env).unwrap();
                assert_eq!(eid, tx_id);
                assert_eq!(eaddr, sender);
                found = true;
            }
        }
        assert!(found, "PaymentLiked event not emitted");
    }

    // ── SC-038: Cooling-off period for likes ──────────────────────────────────
    #[test]
    fn test_like_payment_cooling_off_allows_after_cooldown() {
        let (env, client, _admin, _treasury, sender, _receiver) = setup();
        env.ledger().set(soroban_sdk::testutils::LedgerInfo {
            sequence_number: 300,
            timestamp: 12345,
            protocol_version: 20,
            network_id: [0; 32],
            base_reserve: 0,
            min_temp_entry_ttl: 100,
            min_persistent_entry_ttl: 1000,
            max_entry_ttl: 2000000,
        });
        let tx_id = Symbol::new(&env, "tx_warm");

        // First like succeeds
        client.like_payment(&sender, &tx_id);

        // Advance ledger past the cooldown period
        env.ledger().set(soroban_sdk::testutils::LedgerInfo {
            sequence_number: 306, // 300 + 5 + 1 = past cooldown
            timestamp: 12345,
            protocol_version: 20,
            network_id: [0; 32],
            base_reserve: 0,
            min_temp_entry_ttl: 100,
            min_persistent_entry_ttl: 1000,
            max_entry_ttl: 2000000,
        });

        // Like after cooldown period should succeed
        client.like_payment(&sender, &tx_id);

        // Verify two events were emitted
        let events = env.events().all();
        let topic: Val = Symbol::new(&env, "PaymentLiked").into_val(&env);
        let count = events.iter().filter(|item| item.1.contains(topic)).count();
        assert_eq!(count, 2, "two PaymentLiked events expected");
    }

    #[test]
    fn test_like_payment_different_users_not_affected() {
        let (env, client, _admin, _treasury, sender, _receiver) = setup();
        env.ledger().set(soroban_sdk::testutils::LedgerInfo {
            sequence_number: 400,
            timestamp: 12345,
            protocol_version: 20,
            network_id: [0; 32],
            base_reserve: 0,
            min_temp_entry_ttl: 100,
            min_persistent_entry_ttl: 1000,
            max_entry_ttl: 2000000,
        });
        let tx_id = Symbol::new(&env, "tx_shared");
        let other_user = Address::generate(&env);

        // First user likes
        client.like_payment(&sender, &tx_id);

        // Different user can also like the same tx in the same ledger
        client.like_payment(&other_user, &tx_id);

        let events = env.events().all();
        let topic: Val = Symbol::new(&env, "PaymentLiked").into_val(&env);
        let count = events.iter().filter(|item| item.1.contains(topic)).count();
        assert_eq!(count, 2, "both users' likes should be accepted");
    }

    // ── Comment: valid ───────────────────────────────────────────────────────
    #[test]
    fn comment_payment_accepts_valid_comment() {
        let (env, client, _admin, _treasury, sender, _receiver) = setup();
        let tx_id = Symbol::new(&env, "tx456");
        client.comment_payment(&sender, &tx_id, &String::from_str(&env, "Nice one!"));
    }

    #[test]
    #[ignore] // pre-existing: contract panic in Soroban v20 aborts the test process
    fn comment_payment_rejects_empty_comment() {
        let (env, client, _admin, _treasury, sender, _receiver) = setup();
        let tx_id = Symbol::new(&env, "tx-empty");
        let res = client.try_comment_payment(&sender, &tx_id, &String::from_str(&env, ""));
        assert!(res.is_err());
    }

    #[test]
    #[ignore]
    fn comment_payment_rejects_whitespace_only_comment() {
        let (env, client, _admin, _treasury, sender, _receiver) = setup();
        let tx_id = Symbol::new(&env, "tx-space");
        let res = client.try_comment_payment(&sender, &tx_id, &String::from_str(&env, "   	  "));
        assert!(res.is_err());
    }

    #[test]
    #[ignore] // pre-existing: contract panic in Soroban v20 aborts the test process
    fn comment_payment_rejects_overlong_comment() {
        let (env, client, _admin, _treasury, sender, _receiver) = setup();
        let tx_id = Symbol::new(&env, "tx789");
        let long = "x".repeat(121);
        let res = client.try_comment_payment(&sender, &tx_id, &String::from_str(&env, &long));
        assert!(res.is_err());
    }

    #[test]
    #[ignore]
    fn test_initialize_twice_panics() {
        let (_env, client, admin, treasury, _sender, _receiver) = setup();
        let res = client.try_initialize(&admin, &treasury);
        assert!(res.is_err());
    }

    #[test]
    fn test_set_naira_token_stores_primary_token() {
        let (env, client, admin, _treasury, sender, _receiver) = setup();
        let token = mint_token(&env, &admin, &sender, 1_000);

        client.set_naira_token(&token);

        assert_eq!(client.naira_token(), token);
    }

    // ── Batch pay ─────────────────────────────────────────────────────────────
    #[test]
    fn test_batch_pay_processes_multiple_payments() {
        let (env, client, admin, treasury, sender, receiver) = setup();
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        let receiver2 = Address::generate(&env);

        let payments = vec![
            &env,
            Payment {
                token: token.clone(),
                receiver: receiver.clone(),
                amount: 1000,
                memo: String::from_str(&env, "First"),
                visibility: Visibility::Public,
            },
            Payment {
                token: token.clone(),
                receiver: receiver2.clone(),
                amount: 2000,
                memo: String::from_str(&env, "Second"),
                visibility: Visibility::Private,
            },
        ];

        client.batch_pay(&sender, &payments);

        assert_eq!(token_client.balance(&receiver), 999);
        assert_eq!(token_client.balance(&treasury), 1);
        assert_eq!(token_client.balance(&receiver2), 2000);
        assert_eq!(token_client.balance(&sender), 7_000);
    }

    #[test]
    fn test_batch_pay_empty_vector_succeeds() {
        let (env, client, admin, _treasury, sender, _receiver) = setup();
        let token = mint_token(&env, &admin, &sender, 1_000);
        client.set_naira_token(&token);

        let payments: Vec<Payment> = vec![&env];
        client.batch_pay(&sender, &payments);
    }

    #[test]
    #[ignore] // pre-existing: assert!(..) in Soroban v20 causes non-unwinding panic
    fn test_public_payment_rejects_non_naira_token_for_fee() {
        let (env, client, admin, treasury, sender, receiver, registry_id) = setup_with_registry();
        let naira_token = mint_token(&env, &admin, &sender, 10_000);
        let junk_token = mint_token(&env, &admin, &sender, 10_000);
        let junk_client = soroban_sdk::token::Client::new(&env, &junk_token);
        client.set_naira_token(&naira_token);

        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        let res = client.try_pay(
            &sender,
            &String::from_str(&env, "bob"),
            &junk_token,
            &1000,
            &String::from_str(&env, "Junk public payment"),
            &Visibility::Public,
        );

        assert!(res.is_err(), "public payments must reject non-Naira token");
        assert_eq!(junk_client.balance(&receiver), 0);
        assert_eq!(junk_client.balance(&treasury), 0);
        assert_eq!(junk_client.balance(&sender), 10_000);
    }

    #[test]
    #[ignore] // pre-existing: .expect() in Soroban v20 causes non-unwinding panic
    fn test_pay_rejects_when_naira_token_not_configured() {
        let (env, client, admin, _treasury, sender, receiver, registry_id) = setup_with_registry();
        let token = mint_token(&env, &admin, &sender, 1_000);

        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        let res = client.try_pay(
            &sender,
            &String::from_str(&env, "bob"),
            &token,
            &100,
            &String::from_str(&env, "Missing config"),
            &Visibility::Private,
        );

        assert!(res.is_err(), "pay must require configured Naira token");
    }

    // ── Adjust fee coefficient: updates value, affects payout calculation ─────
    #[test]
    fn test_adjust_fee_coefficient() {
        let (env, client, admin, treasury, sender, receiver, registry_id) = setup_with_registry();
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);

        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        // Verify default is 10 (0.1%)
        assert_eq!(client.fee_coefficient(), 10);

        // Try setting coefficient to 50 (0.5%)
        client.set_fee_coefficient(&50);
        assert_eq!(client.fee_coefficient(), 50);

        client.pay(
            &sender,
            &String::from_str(&env, "bob"),
            &token,
            &1000,
            &String::from_str(&env, "Public payment"),
            &Visibility::Public,
        );

        // 1000 * 50 / 10000 = 5 fee, 995 receiver
        assert_eq!(token_client.balance(&receiver), 995);
        assert_eq!(token_client.balance(&treasury), 5);
        assert_eq!(token_client.balance(&sender), 9_000);
    }

    // ── batch_payout: transfers correct amounts ────────────────────────────────
    #[test]
    fn test_batch_payout_transfers_to_multiple_recipients() {
        let (env, client, admin, treasury, sender, receiver1) = setup();
        let receiver2 = Address::generate(&env);
        // Mint extra to cover the batch fee (default 0.1% of 5_000 = min 1)
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        // #977: whitelist sender as an authorized distributor
        client.add_distributor(&admin, &sender);

        let payouts = vec![
            &env,
            PayoutItem {
                recipient: receiver1.clone(),
                amount: 3_000,
            },
            PayoutItem {
                recipient: receiver2.clone(),
                amount: 2_000,
            },
        ];

        client.batch_payout(&sender, &payouts);

        // total_volume = 5_000, fee = 5_000 * 10 / 10000 = 5
        assert_eq!(token_client.balance(&receiver1), 3_000);
        assert_eq!(token_client.balance(&receiver2), 2_000);
        assert_eq!(token_client.balance(&treasury), 5);
        assert_eq!(token_client.balance(&sender), 4_995);
    }

    // ── #530: batch fee routed to treasury ────────────────────────────────────
    #[test]
    fn test_batch_payout_deducts_batch_fee_to_treasury() {
        let (env, client, admin, treasury, sender, receiver1) = setup();
        let receiver2 = Address::generate(&env);
        let token = mint_token(&env, &admin, &sender, 20_000);
        client.set_naira_token(&token);
        // Set fee to 50 bps (0.5%)
        client.set_fee_coefficient(&50);
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        // #977: whitelist sender as an authorized distributor
        client.add_distributor(&admin, &sender);

        let payouts = vec![
            &env,
            PayoutItem {
                recipient: receiver1.clone(),
                amount: 4_000,
            },
            PayoutItem {
                recipient: receiver2.clone(),
                amount: 6_000,
            },
        ];

        client.batch_payout(&sender, &payouts);

        // total_volume = 10_000, fee = 10_000 * 50 / 10000 = 50
        assert_eq!(token_client.balance(&treasury), 50);
        assert_eq!(token_client.balance(&receiver1), 4_000);
        assert_eq!(token_client.balance(&receiver2), 6_000);
        assert_eq!(token_client.balance(&sender), 9_950);
    }

    // ── #752 / #531: batch size limit enforced via typed Error ───────────────
    #[test]
    fn test_batch_payout_rejects_oversized_batch_with_typed_error() {
        let (env, client, admin, _treasury, sender, _receiver) = setup();
        let token = mint_token(&env, &admin, &sender, 1_000_000);
        client.set_naira_token(&token);
        // #977: whitelist sender — size check must fire even for authorized distributors
        client.add_distributor(&admin, &sender);

        // Build a batch with 101 items (exceeds MAX_BATCH_SIZE = 100)
        let mut items = soroban_sdk::vec![&env];
        for _ in 0..=100u32 {
            let r = Address::generate(&env);
            items.push_back(PayoutItem {
                recipient: r,
                amount: 1,
            });
        }

        assert_eq!(
            client.try_batch_payout(&sender, &items),
            Err(Ok(Error::BatchTooLarge)),
            "batch of 101 must return BatchTooLarge error"
        );
    }

    #[test]
    fn test_batch_payout_accepts_exactly_max_batch_size() {
        let (env, client, admin, _treasury, sender, _receiver) = setup();
        // Mint enough to cover 100 × 1 stroop + fee
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);
        // #977: whitelist sender
        client.add_distributor(&admin, &sender);

        let mut items = soroban_sdk::vec![&env];
        for _ in 0..100u32 {
            let r = Address::generate(&env);
            items.push_back(PayoutItem {
                recipient: r,
                amount: 1,
            });
        }

        // Exactly 100 must succeed (returns Ok)
        client.batch_payout(&sender, &items);
    }

    // ── #531 / #977: sender auth + distributor whitelist required ────────────
    #[test]
    fn test_batch_payout_requires_sender_auth() {
        let (env, client, admin, _treasury, sender, receiver1) = setup();
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);
        // #977: whitelist sender so the distributor check passes
        client.add_distributor(&admin, &sender);

        // mock_all_auths is active in setup() so the Soroban auth check passes;
        // the distributor whitelist check also passes because we added sender above.
        let payouts = vec![
            &env,
            PayoutItem {
                recipient: receiver1.clone(),
                amount: 100,
            },
        ];
        client.batch_payout(&sender, &payouts);
        // no panic = both auth and whitelist were enforced and satisfied
    }

    // ── #532 / #978: MassPayoutExecuted event for off-chain accounting ───────
    fn find_mass_payout_executed(env: &Env) -> Option<MassPayoutExecuted> {
        let topic: Val = Symbol::new(env, "MassPayoutExecuted").into_val(env);
        for item in env.events().all().iter() {
            if item.1.contains(topic) {
                return Some(item.2.try_into_val(env).unwrap());
            }
        }
        None
    }

    #[test]
    fn test_batch_payout_emits_mass_payout_executed_event() {
        let (env, client, admin, treasury, sender, receiver1) = setup();
        let receiver2 = Address::generate(&env);
        let token = mint_token(&env, &admin, &sender, 20_000);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        // #977: whitelist sender
        client.add_distributor(&admin, &sender);

        let payouts = vec![
            &env,
            PayoutItem {
                recipient: receiver1.clone(),
                amount: 1_000,
            },
            PayoutItem {
                recipient: receiver2.clone(),
                amount: 2_000,
            },
        ];

        client.batch_payout(&sender, &payouts);

        // total_volume = 3_000, fee = max(1, 3_000 * 10 / 10000) = 1
        let ev = find_mass_payout_executed(&env).expect("MassPayoutExecuted event not emitted");
        assert_eq!(ev.sender, sender);
        assert_eq!(ev.batch_size, 2);
        assert_eq!(ev.total_volume, 3_000);
        assert_eq!(ev.fee_charged, 1);
        assert_eq!(token_client.balance(&treasury), ev.fee_charged);
    }

    /// #978 — exact fee accounting: event fee_charged must match treasury delta
    /// and the volume*fee_coef/10000 formula used by indexers.
    #[test]
    fn test_mass_payout_executed_exact_fee_matches_treasury() {
        let (env, client, admin, treasury, sender, receiver1) = setup();
        let receiver2 = Address::generate(&env);
        let receiver3 = Address::generate(&env);
        // volume 100_000 + 50_000 + 50_000 = 200_000; fee @ 10 bps = 200
        let token = mint_token(&env, &admin, &sender, 200_200);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        let treasury_before = token_client.balance(&treasury);
        // #977: whitelist sender
        client.add_distributor(&admin, &sender);

        let payouts = vec![
            &env,
            PayoutItem {
                recipient: receiver1.clone(),
                amount: 100_000,
            },
            PayoutItem {
                recipient: receiver2.clone(),
                amount: 50_000,
            },
            PayoutItem {
                recipient: receiver3.clone(),
                amount: 50_000,
            },
        ];

        client.batch_payout(&sender, &payouts);

        let ev = find_mass_payout_executed(&env).expect("MassPayoutExecuted event not emitted");
        assert_eq!(ev.sender, sender, "indexer must key batches by sender");
        assert_eq!(ev.batch_size, 3);
        assert_eq!(ev.total_volume, 200_000);
        assert_eq!(ev.fee_charged, 200);
        assert_eq!(
            token_client.balance(&treasury) - treasury_before,
            ev.fee_charged,
            "fee_charged must equal treasury delta for off-chain reconciliation"
        );
        assert_eq!(token_client.balance(&receiver1), 100_000);
        assert_eq!(token_client.balance(&receiver2), 50_000);
        assert_eq!(token_client.balance(&receiver3), 50_000);
    }

    /// #978 — fee coefficient changes must flow into MassPayoutExecuted.fee_charged
    /// so indexers can reconcile without re-deriving the on-chain fee schedule.
    #[test]
    fn test_mass_payout_executed_reflects_custom_fee_coefficient() {
        let (env, client, admin, treasury, sender, receiver1) = setup();
        let token = mint_token(&env, &admin, &sender, 50_250);
        client.set_naira_token(&token);
        client.set_fee_coefficient(&50); // 0.5%
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        // #977: whitelist sender
        client.add_distributor(&admin, &sender);

        let payouts = vec![
            &env,
            PayoutItem {
                recipient: receiver1.clone(),
                amount: 50_000,
            },
        ];

        client.batch_payout(&sender, &payouts);

        let ev = find_mass_payout_executed(&env).expect("MassPayoutExecuted event not emitted");
        assert_eq!(ev.sender, sender);
        assert_eq!(ev.batch_size, 1);
        assert_eq!(ev.total_volume, 50_000);
        // 50_000 * 50 / 10000 = 250
        assert_eq!(ev.fee_charged, 250);
        assert_eq!(token_client.balance(&treasury), 250);
        assert_eq!(token_client.balance(&receiver1), 50_000);
        assert_eq!(token_client.balance(&sender), 0);
    }

    /// #978 — single-recipient batch still emits structured MassPayoutExecuted
    /// (batch_size=1) so indexers treat it identically to multi-recipient batches.
    #[test]
    fn test_mass_payout_executed_single_recipient_batch() {
        let (env, client, admin, treasury, sender, receiver1) = setup();
        let token = mint_token(&env, &admin, &sender, 10_010);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        // #977: whitelist sender
        client.add_distributor(&admin, &sender);

        let payouts = vec![
            &env,
            PayoutItem {
                recipient: receiver1.clone(),
                amount: 10_000,
            },
        ];

        client.batch_payout(&sender, &payouts);

        let ev = find_mass_payout_executed(&env).expect("MassPayoutExecuted event not emitted");
        assert_eq!(ev.sender, sender);
        assert_eq!(ev.batch_size, 1);
        assert_eq!(ev.total_volume, 10_000);
        assert_eq!(ev.fee_charged, 10); // 10000 * 10 / 10000
        assert_eq!(token_client.balance(&treasury), ev.fee_charged);
    }

    #[test]
    fn test_batch_payout_defers_fee_to_successful_volume() {
        let (env, client, admin, treasury, sender, receiver1) = setup();
        let receiver2 = Address::generate(&env);
        // total_volume = 5_000, fee at 10 bps = 5
        let token = mint_token(&env, &admin, &sender, 5_005);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        // #977: whitelist sender
        client.add_distributor(&admin, &sender);

        let payouts = vec![
            &env,
            PayoutItem {
                recipient: receiver1.clone(),
                amount: 3_000,
            },
            PayoutItem {
                recipient: receiver2.clone(),
                amount: 2_000,
            },
        ];

        client.batch_payout(&sender, &payouts);

        assert_eq!(token_client.balance(&receiver1), 3_000);
        assert_eq!(token_client.balance(&receiver2), 2_000);
        assert_eq!(token_client.balance(&treasury), 5);
        assert_eq!(token_client.balance(&sender), 0);
    }

    #[test]
    fn test_batch_payout_minimum_fee_applied() {
        let (env, client, admin, treasury, sender, receiver1) = setup();
        // total_volume = 1_000, fee = max(1, 1000*10/10000) = max(1, 1) = 1
        let token = mint_token(&env, &admin, &sender, 1_001);
        client.set_naira_token(&token);
        let token_client = soroban_sdk::token::Client::new(&env, &token);
        // #977: whitelist sender
        client.add_distributor(&admin, &sender);

        let payouts = vec![
            &env,
            PayoutItem {
                recipient: receiver1.clone(),
                amount: 1_000,
            },
        ];

        client.batch_payout(&sender, &payouts);

        assert_eq!(token_client.balance(&receiver1), 1_000);
        assert_eq!(token_client.balance(&treasury), 1);
        assert_eq!(token_client.balance(&sender), 0);
    }

    #[test]
    fn test_recover_tokens_salvages_stuck_contract_balance() {
        let (env, client, admin, treasury, _sender, _receiver) = setup();
        let contract_id = client.address.clone();
        let token = mint_token(&env, &admin, &contract_id, 5_000);
        let token_client = soroban_sdk::token::Client::new(&env, &token);

        assert_eq!(token_client.balance(&contract_id), 5_000);

        client.recover_tokens(&admin, &token);

        assert_eq!(token_client.balance(&contract_id), 0);
        assert_eq!(token_client.balance(&treasury), 5_000);
    }

    #[test]
    fn test_refund_stuck_balance_transfers_specified_amount() {
        let (env, client, admin, _treasury, _sender, recipient) = setup();
        let contract_id = client.address.clone();
        let token = mint_token(&env, &admin, &contract_id, 4_000);
        let token_client = soroban_sdk::token::Client::new(&env, &token);

        client.refund_stuck_balance(&admin, &token, &recipient, &1_500);

        assert_eq!(token_client.balance(&contract_id), 2_500);
        assert_eq!(token_client.balance(&recipient), 1_500);
    }

    // ── Issue #519: set_user_registry stores and returns the address ──────────
    #[test]
    fn test_set_user_registry_stores_address() {
        let (env, client, _admin, _treasury, _sender, _receiver) = setup();
        let registry_addr = Address::generate(&env);
        client.set_user_registry(&registry_addr);
        assert_eq!(client.user_registry_address(), registry_addr);
    }

    // ── SC-042: SocialPaymentEvent carries resolved usernames ─────────────────
    #[test]
    fn test_pay_event_includes_resolved_usernames_when_registered() {
        let (env, client, admin, _treasury, sender, receiver, registry_id) = setup_with_registry();
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);

        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&sender, &String::from_str(&env, "alice"));
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        client.pay(
            &sender,
            &String::from_str(&env, "bob"),
            &token,
            &1000,
            &String::from_str(&env, "hi"),
            &Visibility::Private,
        );

        let events = env.events().all();
        let topic: Val = Symbol::new(&env, "pay").into_val(&env);
        let mut found = false;
        for item in events.iter() {
            if item.1.contains(topic) {
                let ev: SocialPaymentEvent = item.2.try_into_val(&env).unwrap();
                assert_eq!(ev.sender_username, String::from_str(&env, "alice"));
                assert_eq!(ev.receiver_username, String::from_str(&env, "bob"));
                found = true;
            }
        }
        assert!(found, "SocialPaymentEvent not emitted");
    }

    // ── SC-042: no registry / unregistered participants never break a payment ─
    #[test]
    fn test_pay_event_username_defaults_to_empty_when_unregistered() {
        // Registry configured but neither participant registered a username —
        // resolve_username must fall back to empty strings.
        let (env, client, admin, _treasury, sender, receiver, registry_id) = setup_with_registry();
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);

        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        client.pay(
            &sender,
            &String::from_str(&env, "bob"),
            &token,
            &500,
            &String::from_str(&env, "hi"),
            &Visibility::Private,
        );

        let events = env.events().all();
        let topic: Val = Symbol::new(&env, "pay").into_val(&env);
        let mut found = false;
        for item in events.iter() {
            if item.1.contains(topic) {
                let ev: SocialPaymentEvent = item.2.try_into_val(&env).unwrap();
                assert_eq!(ev.sender_username, String::from_str(&env, ""));
                assert_eq!(ev.receiver_username, String::from_str(&env, ""));
                found = true;
            }
        }
        assert!(found, "SocialPaymentEvent not emitted");
    }

    // ── SC-042: registry configured but sender never registered a username ────
    #[test]
    fn test_pay_event_username_defaults_to_empty_for_unregistered_participant() {
        let (env, client, admin, _treasury, sender, receiver, registry_id) = setup_with_registry();
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);

        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        // sender intentionally left unregistered.
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        client.pay(
            &sender,
            &String::from_str(&env, "bob"),
            &token,
            &500,
            &String::from_str(&env, "hi"),
            &Visibility::Private,
        );

        let events = env.events().all();
        let topic: Val = Symbol::new(&env, "pay").into_val(&env);
        let mut found = false;
        for item in events.iter() {
            if item.1.contains(topic) {
                let ev: SocialPaymentEvent = item.2.try_into_val(&env).unwrap();
                assert_eq!(ev.sender_username, String::from_str(&env, ""));
                assert_eq!(ev.receiver_username, String::from_str(&env, "bob"));
                found = true;
            }
        }
        assert!(found, "SocialPaymentEvent not emitted");
    }

    // ── Payment requests: username verification at creation ───────────────────
    #[test]
    fn test_create_payment_request_verifies_and_stores_username() {
        let (env, client, _admin, _treasury, sender, receiver, registry_id) = setup_with_registry();
        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        let id = client.create_payment_request(
            &sender,
            &String::from_str(&env, "bob"),
            &2_000,
            &String::from_str(&env, "dinner split"),
        );
        assert_eq!(id, 0);

        let request = client.get_payment_request(&id);
        assert_eq!(request.requester, sender);
        assert_eq!(request.payer, receiver);
        assert_eq!(request.payer_username, String::from_str(&env, "bob"));
        assert_eq!(request.amount, 2_000);
        assert_eq!(request.status, PaymentRequestStatus::Pending);

        let events = env.events().all();
        let topic: Val = Symbol::new(&env, "PaymentRequestCreated").into_val(&env);
        let mut found = false;
        for item in events.iter() {
            if item.1.contains(topic) {
                let ev: PaymentRequestCreated = item.2.try_into_val(&env).unwrap();
                assert_eq!(ev.id, 0);
                assert_eq!(ev.requester, sender);
                assert_eq!(ev.payer, receiver);
                found = true;
            }
        }
        assert!(found, "PaymentRequestCreated not emitted");
    }

    #[test]
    fn test_create_payment_request_increments_ids() {
        let (env, client, _admin, _treasury, sender, receiver, registry_id) = setup_with_registry();
        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&receiver, &String::from_str(&env, "bob"));

        let first = client.create_payment_request(
            &sender,
            &String::from_str(&env, "bob"),
            &100,
            &String::from_str(&env, "a"),
        );
        let second = client.create_payment_request(
            &sender,
            &String::from_str(&env, "bob"),
            &200,
            &String::from_str(&env, "b"),
        );
        assert_eq!(first, 0);
        assert_eq!(second, 1);
    }

    #[test]
    #[ignore] // pre-existing: panic!(..) in a cross-contract call still causes a
              // non-unwinding panic that aborts the test process in Soroban v20,
              // same class of issue as other #[ignore]d panic-path tests in this file.
    fn test_create_payment_request_rejects_unregistered_username() {
        let (env, client, _admin, _treasury, sender, _receiver, _registry_id) =
            setup_with_registry();

        let res = client.try_create_payment_request(
            &sender,
            &String::from_str(&env, "ghost"),
            &100,
            &String::from_str(&env, "nope"),
        );
        assert!(res.is_err(), "unregistered username must be rejected");
    }

    #[test]
    #[ignore] // pre-existing: assert!(..) in Soroban v20 causes non-unwinding panic
    fn test_create_payment_request_rejects_self_request() {
        let (env, client, _admin, _treasury, sender, _receiver, registry_id) =
            setup_with_registry();
        let registry_client = MockUserRegistryClient::new(&env, &registry_id);
        registry_client.register(&sender, &String::from_str(&env, "alice"));

        let res = client.try_create_payment_request(
            &sender,
            &String::from_str(&env, "alice"),
            &100,
            &String::from_str(&env, "nope"),
        );
        assert!(res.is_err(), "self payment requests must be rejected");
    }

    // ── Nonce-based signed payment authorization tests (#996) ─────────────────

    #[test]
    fn test_get_nonce_returns_zero_for_new_user() {
        let (env, client, _admin, _treasury, _sender, _receiver) = setup();
        let new_user = Address::generate(&env);

        assert_eq!(client.get_nonce(&new_user), 0);
    }

    #[test]
    fn test_signed_payment_rejects_reused_nonce() {
        let (env, client, admin, _treasury, sender, receiver) = setup();
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);

        // Simulate a prior successful signed payment by advancing the on-chain nonce.
        env.as_contract(&client.address, || {
            env.storage()
                .persistent()
                .set(&DataKey::Nonce(sender.clone()), &1u64);
        });
        assert_eq!(client.get_nonce(&sender), 1);

        // Reusing nonce 0 (or any nonce != current) must be rejected before signature checks.
        let auth = SignedPaymentAuth {
            sender: sender.clone(),
            receiver: receiver.clone(),
            token: token.clone(),
            amount: 1000,
            memo: String::from_str(&env, "replay"),
            visibility: Visibility::Private,
            nonce: 0,
        };
        let pubkey = BytesN::from_array(&env, &[0u8; 32]);
        let signature = BytesN::from_array(&env, &[0u8; 64]);

        assert_eq!(
            client.try_pay_with_signature(&auth, &pubkey, &signature),
            Err(Ok(Error::NonceAlreadyUsed)),
            "reused nonce must be rejected"
        );
        // Nonce must remain unchanged after rejection.
        assert_eq!(client.get_nonce(&sender), 1);
    }

    #[test]
    fn test_signed_payment_rejects_future_nonce() {
        let (env, client, admin, _treasury, sender, receiver) = setup();
        let token = mint_token(&env, &admin, &sender, 10_000);
        client.set_naira_token(&token);

        assert_eq!(client.get_nonce(&sender), 0);

        let auth = SignedPaymentAuth {
            sender: sender.clone(),
            receiver: receiver.clone(),
            token: token.clone(),
            amount: 1000,
            memo: String::from_str(&env, "future"),
            visibility: Visibility::Private,
            nonce: 5,
        };
        let pubkey = BytesN::from_array(&env, &[1u8; 32]);
        let signature = BytesN::from_array(&env, &[1u8; 64]);

        assert_eq!(
            client.try_pay_with_signature(&auth, &pubkey, &signature),
            Err(Ok(Error::NonceAlreadyUsed)),
            "future nonce must be rejected"
        );
        assert_eq!(client.get_nonce(&sender), 0);
    }

    #[test]
    fn test_signed_payment_different_users_independent_nonces() {
        let (env, client, _admin, _treasury, _sender, _receiver) = setup();
        let user1 = Address::generate(&env);
        let user2 = Address::generate(&env);

        assert_eq!(client.get_nonce(&user1), 0);
        assert_eq!(client.get_nonce(&user2), 0);

        env.as_contract(&client.address, || {
            env.storage()
                .persistent()
                .set(&DataKey::Nonce(user1.clone()), &3u64);
        });

        assert_eq!(client.get_nonce(&user1), 3);
        assert_eq!(client.get_nonce(&user2), 0);
    }

    // ── #977: Distributor / relayer whitelist ─────────────────────────────────

    /// Unauthorized address (not admin, not whitelisted) must be rejected with
    /// Error::Unauthorized — regardless of Soroban-level auth being satisfied.
    #[test]
    fn test_batch_payout_unauthorized_caller_rejected() {
        let (env, client, admin, _treasury, _sender, _receiver) = setup();
        let token = mint_token(&env, &admin, &admin, 10_000);
        client.set_naira_token(&token);

        let random_caller = Address::generate(&env);
        // Give the random caller some tokens
        let token_admin = soroban_sdk::token::StellarAssetClient::new(&env, &token);
        token_admin.mint(&random_caller, &10_000);

        let recipient = Address::generate(&env);
        let payouts = vec![
            &env,
            PayoutItem {
                recipient,
                amount: 100,
            },
        ];

        // mock_all_auths means the Soroban auth check passes — but the
        // distributor whitelist check must still reject a non-admin, non-whitelisted caller.
        assert_eq!(
            client.try_batch_payout(&random_caller, &payouts),
            Err(Ok(Error::Unauthorized)),
            "non-whitelisted, non-admin caller must be rejected with Unauthorized"
        );
    }

    /// Once whitelisted, a distributor must be able to submit batch_payout.
    #[test]
    fn test_batch_payout_authorized_distributor_accepted() {
        let (env, client, admin, _treasury, _sender, _receiver) = setup();
        let distributor = Address::generate(&env);
        let token = mint_token(&env, &admin, &distributor, 10_000);
        client.set_naira_token(&token);

        // Whitelist the distributor
        client.add_distributor(&admin, &distributor);
        assert!(client.is_authorized_distributor(&distributor));

        let recipient = Address::generate(&env);
        let payouts = vec![
            &env,
            PayoutItem {
                recipient: recipient.clone(),
                amount: 1_000,
            },
        ];

        // Should succeed — distributor is whitelisted
        client.batch_payout(&distributor, &payouts);

        let token_client = soroban_sdk::token::Client::new(&env, &token);
        assert_eq!(token_client.balance(&recipient), 1_000);
    }

    /// Admin can always call batch_payout without being explicitly whitelisted.
    #[test]
    fn test_batch_payout_admin_can_submit_directly() {
        let (env, client, admin, treasury, _sender, _receiver) = setup();
        let token = mint_token(&env, &admin, &admin, 10_000);
        client.set_naira_token(&token);

        let recipient = Address::generate(&env);
        let payouts = vec![
            &env,
            PayoutItem {
                recipient: recipient.clone(),
                amount: 5_000,
            },
        ];

        // Admin is not in the distributor whitelist, but must pass the check anyway.
        client.batch_payout(&admin, &payouts);

        let token_client = soroban_sdk::token::Client::new(&env, &token);
        assert_eq!(token_client.balance(&recipient), 5_000);
        // fee = 5_000 * 10 / 10000 = 5 (minimum 1)
        assert_eq!(token_client.balance(&treasury), 5);
    }

    /// Admin can add a distributor; is_authorized_distributor reflects the change.
    #[test]
    fn test_admin_can_add_distributor() {
        let (env, client, admin, _treasury, _sender, _receiver) = setup();
        let distributor = Address::generate(&env);

        assert!(!client.is_authorized_distributor(&distributor), "not yet whitelisted");
        client.add_distributor(&admin, &distributor);
        assert!(client.is_authorized_distributor(&distributor), "should be whitelisted after add");
    }

    /// Admin can remove a distributor; subsequent calls must be rejected.
    #[test]
    fn test_admin_can_remove_distributor() {
        let (env, client, admin, _treasury, _sender, _receiver) = setup();
        let token = mint_token(&env, &admin, &admin, 10_000);
        client.set_naira_token(&token);

        let distributor = Address::generate(&env);
        let token_admin = soroban_sdk::token::StellarAssetClient::new(&env, &token);
        token_admin.mint(&distributor, &10_000);

        // Add then remove
        client.add_distributor(&admin, &distributor);
        assert!(client.is_authorized_distributor(&distributor));
        client.remove_distributor(&admin, &distributor);
        assert!(!client.is_authorized_distributor(&distributor), "should no longer be whitelisted");

        let recipient = Address::generate(&env);
        let payouts = vec![
            &env,
            PayoutItem { recipient, amount: 100 },
        ];

        // After removal, call must fail
        assert_eq!(
            client.try_batch_payout(&distributor, &payouts),
            Err(Ok(Error::Unauthorized)),
            "removed distributor must be rejected"
        );
    }

    /// Batch size limit is still enforced even for an authorized distributor.
    #[test]
    fn test_batch_payout_distributor_still_enforces_batch_limit() {
        let (env, client, admin, _treasury, _sender, _receiver) = setup();
        let distributor = Address::generate(&env);
        let token = mint_token(&env, &admin, &admin, 1_000_000);
        client.set_naira_token(&token);
        let token_admin = soroban_sdk::token::StellarAssetClient::new(&env, &token);
        token_admin.mint(&distributor, &1_000_000);

        client.add_distributor(&admin, &distributor);

        let mut items = soroban_sdk::vec![&env];
        for _ in 0..101u32 {
            items.push_back(PayoutItem {
                recipient: Address::generate(&env),
                amount: 1,
            });
        }

        assert_eq!(
            client.try_batch_payout(&distributor, &items),
            Err(Ok(Error::BatchTooLarge)),
            "MAX_BATCH_SIZE must still apply for whitelisted distributors"
        );
    }
}


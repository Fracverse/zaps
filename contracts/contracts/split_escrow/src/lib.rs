#![no_std]
//! Isolated custody for split payments. Each split pins its asset and payee.

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, token, Address, Env, Symbol};

#[cfg(test)]
mod test;

const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND_TO: u32 = 518_400;
pub const ASSET_DECIMALS: u32 = 7;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    AlreadyInitialized = 2,
    InvalidAsset = 3,
    InvalidAmount = 4,
    EscrowNotFound = 5,
    EscrowExists = 6,
    UnauthorizedManager = 7,
    UnauthorizedRecipient = 8,
    AlreadyClaimed = 9,
    NothingToRefund = 10,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowAccount {
    pub split_id: u64,
    pub asset: Address,
    pub recipient: Address,
    pub balance: i128,
    pub claimed: bool,
}

#[contracttype]
#[derive(Clone)]
enum DataKey { Manager, Account(u64), Deposit(u64, Address), Refunded(u64, Address) }

#[contract]
pub struct SplitEscrowContract;

#[contractimpl]
impl SplitEscrowContract {
    pub fn initialize(env: Env, manager: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Manager) { return Err(Error::AlreadyInitialized); }
        manager.require_auth();
        env.storage().instance().set(&DataKey::Manager, &manager);
        extend_instance(&env);
        Ok(())
    }

    pub fn get_manager(env: Env) -> Result<Address, Error> {
        env.storage().instance().get(&DataKey::Manager).ok_or(Error::NotInitialized)
    }

    pub fn create_escrow(env: Env, split_id: u64, asset: Address, recipient: Address) -> Result<(), Error> {
        require_manager(&env)?;
        validate_asset(&env, &asset)?;
        let key = DataKey::Account(split_id);
        if env.storage().persistent().has(&key) { return Err(Error::EscrowExists); }
        put(&env, &key, &EscrowAccount { split_id, asset: asset.clone(), recipient, balance: 0, claimed: false });
        env.events().publish((Symbol::new(&env, "escrow_created"), split_id), asset);
        Ok(())
    }

    pub fn deposit(env: Env, split_id: u64, payer: Address, amount: i128) -> Result<(), Error> {
        if amount <= 0 { return Err(Error::InvalidAmount); }
        let mut account: EscrowAccount = read(&env, &DataKey::Account(split_id)).ok_or(Error::EscrowNotFound)?;
        if account.claimed { return Err(Error::AlreadyClaimed); }
        payer.require_auth();
        token::Client::new(&env, &account.asset).transfer(&payer, &env.current_contract_address(), &amount);
        account.balance = account.balance.checked_add(amount).ok_or(Error::InvalidAmount)?;
        let key = DataKey::Deposit(split_id, payer.clone());
        let prior: i128 = read(&env, &key).unwrap_or(0);
        put(&env, &key, &prior.checked_add(amount).ok_or(Error::InvalidAmount)?);
        put(&env, &DataKey::Account(split_id), &account);
        env.events().publish((Symbol::new(&env, "escrow_deposited"), split_id, payer), amount);
        Ok(())
    }

    pub fn claim(env: Env, split_id: u64, recipient: Address) -> Result<i128, Error> {
        require_manager(&env)?;
        let mut account: EscrowAccount = read(&env, &DataKey::Account(split_id)).ok_or(Error::EscrowNotFound)?;
        if recipient != account.recipient { return Err(Error::UnauthorizedRecipient); }
        if account.claimed { return Err(Error::AlreadyClaimed); }
        let amount = account.balance;
        account.balance = 0;
        account.claimed = true;
        put(&env, &DataKey::Account(split_id), &account);
        if amount > 0 { token::Client::new(&env, &account.asset).transfer(&env.current_contract_address(), &recipient, &amount); }
        env.events().publish((Symbol::new(&env, "escrow_released"), split_id, recipient), amount);
        Ok(amount)
    }

    pub fn refund(env: Env, split_id: u64, payer: Address) -> Result<i128, Error> {
        let account: EscrowAccount = read(&env, &DataKey::Account(split_id)).ok_or(Error::EscrowNotFound)?;
        let key = DataKey::Deposit(split_id, payer.clone());
        let amount: i128 = read(&env, &key).unwrap_or(0);
        if amount <= 0 || read::<bool>(&env, &DataKey::Refunded(split_id, payer.clone())).unwrap_or(false) { return Err(Error::NothingToRefund); }
        put(&env, &DataKey::Refunded(split_id, payer.clone()), &true);
        if amount > account.balance { return Err(Error::InvalidAmount); }
        // Reserve the refund before transferring, preventing a duplicate claim.
        let mut updated = account.clone();
        updated.balance -= amount;
        put(&env, &DataKey::Account(split_id), &updated);
        token::Client::new(&env, &account.asset).transfer(&env.current_contract_address(), &payer, &amount);
        env.events().publish((Symbol::new(&env, "escrow_refunded"), split_id, payer), amount);
        Ok(amount)
    }

    pub fn get_account(env: Env, split_id: u64) -> Result<EscrowAccount, Error> { read(&env, &DataKey::Account(split_id)).ok_or(Error::EscrowNotFound) }
    pub fn get_deposit(env: Env, split_id: u64, payer: Address) -> Result<i128, Error> {
        if read::<EscrowAccount>(&env, &DataKey::Account(split_id)).is_none() { return Err(Error::EscrowNotFound); }
        Ok(read(&env, &DataKey::Deposit(split_id, payer)).unwrap_or(0))
    }

    /// Returns whether the payer's deposit has already been returned. Keeping
    /// this marker separate from the account balance makes refunds idempotent
    /// even when several callers race to trigger one.
    pub fn is_refunded(env: Env, split_id: u64, payer: Address) -> Result<bool, Error> {
        if read::<EscrowAccount>(&env, &DataKey::Account(split_id)).is_none() { return Err(Error::EscrowNotFound); }
        Ok(read(&env, &DataKey::Refunded(split_id, payer)).unwrap_or(false))
    }
}

fn require_manager(env: &Env) -> Result<Address, Error> {
    let manager: Address = env.storage().instance().get(&DataKey::Manager).ok_or(Error::NotInitialized)?;
    manager.require_auth();
    Ok(manager)
}
fn validate_asset(env: &Env, asset: &Address) -> Result<(), Error> {
    match token::Client::new(env, asset).try_decimals() { Ok(Ok(ASSET_DECIMALS)) => Ok(()), _ => Err(Error::InvalidAsset) }
}
fn put<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey, value: &V) {
    env.storage().persistent().set(key, value);
    env.storage().persistent().extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}
fn read<V: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey) -> Option<V> {
    let storage = env.storage().persistent();
    let value = storage.get(key)?;
    storage.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
    Some(value)
}
fn extend_instance(env: &Env) { env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO); }

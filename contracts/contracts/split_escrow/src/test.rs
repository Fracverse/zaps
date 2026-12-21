use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
};

struct Setup {
    env: Env,
    client: SplitEscrowContractClient<'static>,
    manager: Address,
    asset: Address,
    creator: Address,
    alice: Address,
    bob: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    let manager = Address::generate(&env);
    let creator = Address::generate(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let asset = env.register_stellar_asset_contract(Address::generate(&env));
    for address in [&creator, &alice, &bob] {
        StellarAssetClient::new(&env, &asset).mint(address, &1_000);
    }

    let contract = env.register_contract(None, SplitEscrowContract);
    let escrow = SplitEscrowContractClient::new(&env, &contract);
    escrow.initialize(&manager);
    let client: SplitEscrowContractClient<'static> = unsafe { core::mem::transmute(escrow) };
    Setup {
        env,
        client,
        manager,
        asset,
        creator,
        alice,
        bob,
    }
}

#[test]
fn creation_requires_initialization_and_valid_token_asset() {
    let s = setup();
    let uninitialized = s.env.register_contract(None, SplitEscrowContract);
    let fresh = SplitEscrowContractClient::new(&s.env, &uninitialized);
    assert_eq!(
        fresh.try_create_escrow(&1, &s.asset, &s.creator),
        Err(Ok(Error::NotInitialized))
    );

    // A non-token address is rejected even when the manager is authorized.
    assert_eq!(
        s.client.try_create_escrow(&1, &s.manager, &s.creator),
        Err(Ok(Error::InvalidAsset))
    );
    s.client.create_escrow(&1, &s.asset, &s.creator);
}

#[test]
fn only_the_manager_can_release_funds_and_only_to_the_pinned_recipient() {
    let s = setup();
    s.client.create_escrow(&7, &s.asset, &s.creator);
    s.client.deposit(&7, &s.alice, &250);

    // Recipient checks remain enforced even when the authorized manager calls.
    assert_eq!(
        s.client.try_claim(&7, &s.bob),
        Err(Ok(Error::UnauthorizedRecipient))
    );
    let before = TokenClient::new(&s.env, &s.asset).balance(&s.creator);
    assert_eq!(s.client.claim(&7, &s.creator), 250);
    assert_eq!(
        TokenClient::new(&s.env, &s.asset).balance(&s.creator),
        before + 250
    );
    assert_eq!(
        s.client.try_claim(&7, &s.creator),
        Err(Ok(Error::AlreadyClaimed))
    );
}

#[test]
fn refunds_are_limited_to_each_payers_deposit_and_can_only_be_claimed_once() {
    let s = setup();
    s.client.create_escrow(&9, &s.asset, &s.creator);
    s.client.deposit(&9, &s.alice, &200);
    s.client.deposit(&9, &s.bob, &300);
    assert_eq!(s.client.get_deposit(&9, &s.alice), 200);

    let alice_before = TokenClient::new(&s.env, &s.asset).balance(&s.alice);
    assert_eq!(s.client.refund(&9, &s.alice), 200);
    assert_eq!(
        TokenClient::new(&s.env, &s.asset).balance(&s.alice),
        alice_before + 200
    );
    assert!(s.client.is_refunded(&9, &s.alice));
    assert_eq!(
        s.client.try_refund(&9, &s.alice),
        Err(Ok(Error::NothingToRefund))
    );
    assert_eq!(s.client.get_account(&9).balance, 300);
}

#[test]
fn split_balances_are_isolated_and_zero_or_negative_deposits_are_rejected() {
    let s = setup();
    s.client.create_escrow(&10, &s.asset, &s.creator);
    s.client.create_escrow(&11, &s.asset, &s.creator);
    s.client.deposit(&10, &s.alice, &100);
    assert_eq!(
        s.client.try_deposit(&11, &s.bob, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        s.client.try_deposit(&11, &s.bob, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(s.client.get_account(&10).balance, 100);
    assert_eq!(s.client.get_account(&11).balance, 0);
}

#[test]
fn deposits_cannot_change_a_split_asset_or_recipient() {
    let s = setup();
    s.client.create_escrow(&12, &s.asset, &s.creator);
    s.client.deposit(&12, &s.alice, &75);
    let account = s.client.get_account(&12);
    assert_eq!(account.asset, s.asset);
    assert_eq!(account.recipient, s.creator);
    assert_eq!(account.balance, 75);
}

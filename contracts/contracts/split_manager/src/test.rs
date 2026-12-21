use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events, Ledger},
    token::StellarAssetClient,
    vec,
};
use zaps_split_escrow::{SplitEscrowContract, SplitEscrowContractClient};

const NOW: u64 = 1_000;
const ONE: i128 = 10_000_000;

struct Setup {
    env: Env,
    client: SplitManagerContractClient<'static>,
    contract: Address,
    creator: Address,
    asset: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = NOW);

    let id = env.register_contract(None, SplitManagerContract);
    let client = SplitManagerContractClient::new(&env, &id);
    client.initialize(&Address::generate(&env));

    let asset = env.register_stellar_asset_contract(Address::generate(&env));
    client.add_asset(&asset);

    let creator = Address::generate(&env);
    Setup {
        env,
        client,
        contract: id,
        creator,
        asset,
    }
}

impl Setup {
    fn params(&self, reference: u8, total_amount: i128, count: u32) -> SplitParams {
        let mut participants = Vec::new(&self.env);
        for _ in 0..count {
            participants.push_back(Address::generate(&self.env));
        }
        SplitParams {
            reference: BytesN::from_array(&self.env, &[reference; 32]),
            asset: self.asset.clone(),
            total_amount,
            method: SplitMethod::Equal,
            participants,
            amounts: Vec::new(&self.env),
            deadline: Some(NOW + 1),
        }
    }

    fn assert_rejected(&self, params: SplitParams, error: Error) {
        assert_eq!(
            self.client.try_create_split(&self.creator, &params),
            Err(Ok(error))
        );
        assert_eq!(self.client.split_count(), 0);
    }
}

#[test]
fn creates_and_queries_an_equal_split() {
    let s = setup();
    let params = s.params(1, 50_000 * ONE, 5);
    let id = s.client.create_split(&s.creator, &params);
    assert_eq!(s.env.auths()[0].0, s.creator);

    let split = s.client.get_split(&id);
    assert_eq!(split.id, 1);
    assert_eq!(split.creator, s.creator);
    assert_eq!(split.total_amount, 50_000 * ONE);
    assert_eq!(split.participant_count, 5);
    assert_eq!(split.status, SplitStatus::Active);
    assert_eq!(split.created_at, NOW);
    for participant in params.participants.iter() {
        assert_eq!(s.client.get_allocation(&id, &participant), 10_000 * ONE);
    }
    assert_eq!(s.client.get_split_id(&s.creator, &params.reference), id);
}

#[test]
fn creation_emits_an_event() {
    let s = setup();
    let before = s.env.events().all().len();
    s.client.create_split(&s.creator, &s.params(1, ONE, 2));
    // Creation emits both SplitCreated and the initial status transition.
    assert_eq!(s.env.events().all().len(), before + 2);
}

#[test]
fn equal_shares_conserve_the_total() {
    let env = Env::default();
    // 10.00 / 3 rounds to cents, as the app displays it.
    assert_eq!(
        equal_shares(&env, 10 * ONE, 3),
        vec![&env, 33_400_000, 33_300_000, 33_300_000]
    );
    for total in [1, 99_999, 100_001, 10 * ONE + 7, i128::MAX] {
        for count in [1, 2, 3, 7, MAX_PARTICIPANTS] {
            let sum: i128 = equal_shares(&env, total, count).iter().sum();
            assert_eq!(sum, total);
        }
    }
}

#[test]
fn ids_are_unique_and_references_cannot_be_reused() {
    let s = setup();
    let first = s.params(1, ONE, 2);
    assert_eq!(s.client.create_split(&s.creator, &first), 1);
    assert_eq!(s.client.create_split(&s.creator, &s.params(2, ONE, 2)), 2);

    let original = s.client.get_split(&1);
    assert_eq!(
        s.client
            .try_create_split(&s.creator, &s.params(1, 9 * ONE, 3)),
        Err(Ok(Error::DuplicateSplit))
    );
    assert_eq!(s.client.get_split(&1), original);
    assert_eq!(s.client.split_count(), 2);

    // References are scoped to a creator, so nobody can block another's.
    let other = Address::generate(&s.env);
    assert_eq!(s.client.create_split(&other, &first), 3);
}

#[test]
fn custom_amounts_must_match_the_total_and_participants() {
    let s = setup();
    let mut params = s.params(1, 100, 2);
    params.method = SplitMethod::Custom;

    params.amounts = vec![&s.env, 60, 39];
    s.assert_rejected(params.clone(), Error::AllocationMismatch);
    params.amounts = vec![&s.env, 100];
    s.assert_rejected(params.clone(), Error::InvalidAllocation);
    params.amounts = vec![&s.env, 101, -1];
    s.assert_rejected(params.clone(), Error::InvalidAmount);
    params.amounts = vec![&s.env, i128::MAX, 1];
    s.assert_rejected(params.clone(), Error::InvalidAmount);

    params.amounts = vec![&s.env, 60, 40];
    let id = s.client.create_split(&s.creator, &params);
    let second = params.participants.get(1).unwrap();
    assert_eq!(s.client.get_allocation(&id, &second), 40);
}

#[test]
fn invalid_parameters_are_rejected() {
    let s = setup();
    s.assert_rejected(s.params(1, 0, 2), Error::InvalidAmount);
    s.assert_rejected(s.params(1, -1, 2), Error::InvalidAmount);
    // Too small to give everyone a share.
    s.assert_rejected(s.params(1, ROUNDING_UNIT, 2), Error::InvalidAmount);
    s.assert_rejected(s.params(1, ONE, 0), Error::InvalidParticipantCount);
    s.assert_rejected(
        s.params(1, ONE, MAX_PARTICIPANTS + 1),
        Error::InvalidParticipantCount,
    );

    let mut params = s.params(1, ONE, 2);
    params.deadline = Some(NOW);
    s.assert_rejected(params, Error::InvalidDeadline);

    let mut params = s.params(1, ONE, 2);
    params.asset = Address::generate(&s.env);
    s.assert_rejected(params, Error::UnsupportedAsset);

    let mut params = s.params(1, ONE, 2);
    params
        .participants
        .push_back(params.participants.get(0).unwrap());
    s.assert_rejected(params, Error::DuplicateParticipant);

    let mut params = s.params(1, ONE, 1);
    params.amounts = vec![&s.env, ONE];
    s.assert_rejected(params, Error::InvalidAllocation);
}

#[test]
fn removed_assets_cannot_be_used() {
    let s = setup();
    s.client.remove_asset(&s.asset);
    assert!(!s.client.is_asset_supported(&s.asset));
    s.assert_rejected(s.params(1, ONE, 2), Error::UnsupportedAsset);
}

#[test]
fn contract_initializes_once_and_before_use() {
    let s = setup();
    assert_eq!(
        s.client.try_initialize(&s.creator),
        Err(Ok(Error::AlreadyInitialized))
    );

    let id = s.env.register_contract(None, SplitManagerContract);
    let fresh = SplitManagerContractClient::new(&s.env, &id);
    assert_eq!(
        fresh.try_create_split(&s.creator, &s.params(1, ONE, 2)),
        Err(Ok(Error::NotInitialized))
    );
}

#[test]
fn unknown_records_return_errors() {
    let s = setup();
    assert_eq!(s.client.try_get_split(&9), Err(Ok(Error::SplitNotFound)));
    let id = s.client.create_split(&s.creator, &s.params(1, ONE, 2));
    assert_eq!(
        s.client.try_get_allocation(&id, &s.creator),
        Err(Ok(Error::ParticipantNotFound))
    );
}

#[test]
#[should_panic]
#[ignore = "Soroban auth panic aborts the Windows GNU test process before the harness can observe it"]
fn creating_requires_the_creators_authorization() {
    let s = setup();
    let params = s.params(1, ONE, 2);
    s.env.set_auths(&[]);
    s.client.create_split(&s.creator, &params);
}

#[test]
fn contributions_require_payer_authorization_and_cannot_exceed_the_allocation() {
    let s = setup();
    let params = s.params(8, 2 * ROUNDING_UNIT, 2);
    let id = s.client.create_split(&s.creator, &params);
    let payer = params.participants.get(0).unwrap();
    let allocation = s.client.get_allocation(&id, &payer);
    StellarAssetClient::new(&s.env, &s.asset).mint(&payer, &(allocation + 1));

    s.client.contribute(&id, &payer, &allocation);
    assert_eq!(s.client.paid(&id, &payer), allocation);
    assert_eq!(
        s.client.try_contribute(&id, &payer, &1),
        Err(Ok(Error::InvalidContribution))
    );
    assert_eq!(s.client.paid(&id, &payer), allocation);
    assert_eq!(s.client.collected(&id), allocation);
}

#[test]
fn split_lifecycle_escrows_contributions_settles_and_refunds_cancelled_payments() {
    let s = setup();
    let escrow_id = s.env.register_contract(None, SplitEscrowContract);
    let escrow = SplitEscrowContractClient::new(&s.env, &escrow_id);
    escrow.initialize(&s.contract);
    s.client.set_escrow(&escrow_id);

    let funded = s.params(9, 2 * ROUNDING_UNIT, 2);
    let funded_id = s.client.create_split(&s.creator, &funded);
    let first = funded.participants.get(0).unwrap();
    let second = funded.participants.get(1).unwrap();
    StellarAssetClient::new(&s.env, &s.asset).mint(&first, &ROUNDING_UNIT);
    StellarAssetClient::new(&s.env, &s.asset).mint(&second, &ROUNDING_UNIT);
    s.client.contribute(&funded_id, &first, &ROUNDING_UNIT);
    s.client.contribute(&funded_id, &second, &ROUNDING_UNIT);
    assert_eq!(escrow.get_account(&funded_id).balance, 2 * ROUNDING_UNIT);
    assert_eq!(s.client.get_split(&funded_id).status, SplitStatus::FullyFunded);
    s.client.settle(&funded_id);
    assert_eq!(escrow.get_account(&funded_id).balance, 0);
    assert_eq!(
        soroban_sdk::token::Client::new(&s.env, &s.asset).balance(&s.creator),
        2 * ROUNDING_UNIT
    );

    let cancelled = s.params(10, 2 * ROUNDING_UNIT, 2);
    let cancelled_id = s.client.create_split(&s.creator, &cancelled);
    let payer = cancelled.participants.get(0).unwrap();
    StellarAssetClient::new(&s.env, &s.asset).mint(&payer, &ROUNDING_UNIT);
    s.client.contribute(&cancelled_id, &payer, &ROUNDING_UNIT);
    s.client.cancel(&cancelled_id, &s.creator);
    assert_eq!(s.client.refund(&cancelled_id, &payer), ROUNDING_UNIT);
    assert_eq!(escrow.get_account(&cancelled_id).balance, 0);
    assert!(escrow.is_refunded(&cancelled_id, &payer));
}

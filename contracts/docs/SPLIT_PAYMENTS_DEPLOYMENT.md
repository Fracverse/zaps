# Split Payments: Integration and Deployment

The split payment system is composed of two Soroban contracts. The manager stores allocations and lifecycle state. The escrow holds tokens and independently pins the asset, payee, and each payer's refundable deposit. A backend coordinates calls to both contracts; it must treat a transaction as successful only after the relevant contract invocation is confirmed.

## Build and test

Use the same Soroban toolchain as the contract CI and install the `wasm32v1-none` target:

```sh
rustup toolchain install 1.91.0
rustup target add wasm32v1-none --toolchain 1.91.0
cd contracts
cargo +1.91.0 test -p zaps-split-manager -p zaps-split-escrow
cargo +1.91.0 build --target wasm32v1-none --release -p zaps-split-manager -p zaps-split-escrow
```

## Testnet deployment

Create and fund a Stellar CLI identity, then deploy and initialize both contracts:

```sh
stellar keys generate split-deployer
stellar keys fund split-deployer --network testnet
SOURCE_IDENTITY=split-deployer ./scripts/deploy_split_payments.sh testnet
```

The script builds both WASM artifacts, deploys and initializes the manager, then deploys and initializes the escrow with the manager's contract id. It prints the network, admin address, and both contract ids. Save those public values in the deployment configuration; never store a secret key in the repo.

## Backend lifecycle

For each split, the backend should:

1. Call `create_split` with a client-generated 32-byte reference. Store the returned split id and the manager/escrow contract ids.
2. Before a contribution, read the manager's split and allocation. Submit the participant-authorized contribution and deposit in one Soroban transaction when using a coordinating contract. The current contracts expose separate calls; if the backend submits separate transactions, only report the contribution as complete after both are confirmed, and reconcile partial failures from chain state.
3. Read `get_split`, `get_paid`, `get_account`, and `get_deposit` to rebuild user-facing progress. Treat emitted events as an index, not as the accounting source of truth.
4. For a fully funded split, call manager `settle`/`release` and escrow `claim` to pay the pinned recipient. For cancellation or expiry, call manager `refund` and escrow `refund` for each payer. Surface failed token transfers so a payer can restore a trustline and retry.
5. Refresh the manager and escrow persistent entries for every still-open split before their storage TTL expires. Archive the contract ids, split references, and transaction hashes for audit.

## Security and operational assumptions

- Only allowlist token contracts with seven decimals. Fee-on-transfer and rebasing tokens are unsupported because recorded contributions assume exact transfers.
- Participants authorize their own contributions. The manager enforces the participant allocation and remaining balance; the escrow limits each refund to that payer's recorded deposit.
- The escrow's manager address is fixed at initialization. Deploy and initialize both contracts with the intended manager id, and verify `get_manager` before accepting payments.
- A split's original reference and participant set are immutable. Allocation changes are versioned by the manager; consumers should retain the history returned by `get_allocation_version`.
- There is no administrator withdrawal from escrow. A token transfer failure must not be bypassed by changing the pinned recipient.
- Mainnet deployment is blocked unless `ZAPS_MAINNET_RELEASE_APPROVED=yes` is set. This flag is a release gate, not proof of approval; use it only after independent contract review and a recorded release sign-off.

## Upgrade and rollback policy

Soroban contract upgrades replace executable code at an existing contract address; they do not automatically migrate persistent entries. Keep each release's WASM hash, source commit, generated contract spec, and deployment transaction in the release record. Before proposing an upgrade, compare the old and new contract specs and document every storage key and value encoding read by both versions. An upgrade is acceptable only if the new code can read every live record without rewriting it, or if an explicit, tested migration is included.

Limit upgrade authorization to the configured administrator or a separately governed release authority. Use a multisignature-controlled account for production administration. Do not permit the ordinary application backend to upgrade either contract.

The preferred rollback is a forward upgrade to the last known-good WASM while the stored schema remains compatible. Do not roll back if the new version has written a schema the old code cannot decode. In that case, deploy a corrective forward version and preserve the contract address. Test upgrade authorization, old-record reads, representative lifecycle operations, and rollback compatibility on testnet before any mainnet release.

## Contract identifiers

No contract identifiers are committed here because they are network- and deployment-specific. The deployment script prints the manager and escrow ids. Publish the resulting ids alongside the network, WASM hashes, admin address, and deployment transaction hashes after testnet deployment.

# Zaps Circle Contracts: Build, Deployment and Integration

This document covers building, testing, deploying and initialising the Zaps Circle
contracts, the authorisation model you need to configure, and how the backend
connects to them. For the on-chain design (storage, governance, payouts), see
[CIRCLE_CONTRACT_ARCHITECTURE.md](./CIRCLE_CONTRACT_ARCHITECTURE.md).

## Contract crates

| Package | Path | Role | Deployed? |
|---|---|---|---|
| `zaps-circle` | `contracts/circle` | Core circle contract. Each circle is an instance with its own admin, assets, payouts and approvals. | Testnet (template instance, see below) |
| `zaps-circle-factory` | `contracts/circle_factory` | Registry that creates circles on the `zaps-circle` contract and records them. | Testnet |
| `zaps-circles` | `contracts/circles` | Alternative circles contract with its own settings struct (`initialize(creator, admin, settings, assets)`). | Build and test only. Not deployed. |

The three crates are the members of the `contracts/Cargo.toml` workspace.

## Prerequisites

- Rust **1.91.0** (the toolchain pinned in `.github/workflows/ci-contracts.yml`) with the
  `wasm32v1-none` target:
  `rustup toolchain install 1.91.0 && rustup target add wasm32v1-none --toolchain 1.91.0`
- Stellar CLI **25.x** (`stellar --version`).
- A Stellar CLI identity for the deployer. Create one with `stellar keys generate <name>`
  and fund it on testnet with `stellar keys fund <name> --network testnet`.
  Keys stay in the CLI keystore. Never paste secret keys into scripts, issues or commits.

## Build and test

```bash
cd contracts
cargo +1.91.0 test -p zaps-circles -p zaps-circle -p zaps-circle-factory
cargo +1.91.0 build --target wasm32v1-none --release -p zaps-circle -p zaps-circle-factory -p zaps-circles
```

Current status (run on this branch):

- `zaps-circle`: 19 unit tests pass.
- `zaps-circle-factory`: 3 unit tests pass.
- `zaps-circles`: 43 unit tests pass. **4 tests abort** and are skipped in the
  local run: `contribution_requires_contributor_auth`, `initialize_requires_creator_auth`,
  `membership_changes_require_auth`, `set_role_requires_auth`. They call `try_*` without
  mocked auth and expect an `Err`. The soroban-sdk 20 host instead raises a non-unwinding
  panic, which aborts the test binary. Their assertions have not been changed. Fixing them
  needs a decision on the intended test harness.
- The wasm builds for all three crates succeed.

The `wasm32v1-none` target is required. Wasm produced for `wasm32-unknown-unknown` by
Rust 1.91 was rejected at upload on testnet with `WasmVm InvalidAction`.

### Workspace scope

`contracts/Cargo.toml` now lists only the three Zaps Circle crates as members. The other
contracts (`social_payment`, `user_registry`, `naira_token`, `social_graph`,
`allbridge_receiver`, `yield_vault`, `split_registry`, `split_manager`) were removed
from the workspace because they could not be resolved together. They pin
`soroban-sdk` 20 and 22 in one graph, which conflicts on `ctor`. Their sources are
unchanged. They need their own SDK alignment before they can rejoin the workspace.

## Deploying to testnet

```bash
cd contracts
SOURCE_IDENTITY=<stellar-cli-identity-name> ./scripts/deploy_circles.sh testnet
```

The script:

1. Builds `zaps-circle` and `zaps-circle-factory` for `wasm32v1-none` with Rust 1.91.0.
2. Deploys `zaps-circle` and calls `initialize(admin)`.
3. Deploys `zaps-circle-factory` and calls `initialize(admin, circle_contract)`, with the
   circle contract id from step 2.
4. Prints `ZAPS_CIRCLE_CONTRACT_ID` and `ZAPS_CIRCLE_FACTORY_CONTRACT_ID`.

The admin of both contracts is the public address of `SOURCE_IDENTITY`, unless
`ADMIN_ADDRESS` is set.

### Mainnet

The script refuses mainnet unless `ZAPS_MAINNET_RELEASE_APPROVED=yes` is set.
**Do not run mainnet until the security testing is complete and release approval has been
given.** Mainnet deployment is not done.

## Testnet deployment record

Deployed on Stellar testnet with the existing funded CLI identity `navin-deployer`
(public address `GABBTZGCOGX2RV4X3LVTQ4XHQPHX3GEDW53RSBJYYDWWQWPXLLFAGPJP`, which is
also the admin of both contracts).

| Contract | Contract id | Deploy tx | Init tx |
|---|---|---|---|
| `zaps-circle` | `CC7JPDIJWGZM2IGEW3NJHPRH6EALHQY67ZRPP7XLBT3B6PM2NOHJQ4JP` | [0c1b7e0e…](https://stellar.expert/explorer/testnet/tx/0c1b7e0edeabf0ae3e67d144a402c11ac56589c62035f628462b9537372b455d) | [2c035bc0…](https://stellar.expert/explorer/testnet/tx/2c035bc0f2502c6813527f8959a0f48feda490199f352bf31f28bf9243741bb2) |
| `zaps-circle-factory` | `CBFZFHKTIU6Y3UTOACONLNILLDRLZKSLGIM4K5BU5NSF7FAVSR4VQ64Z` | [d8a7b973…](https://stellar.expert/explorer/testnet/tx/d8a7b973b2a30337f4e4b7a9a4170b8f0454defcf8ba0b2e1610398d59159302) | [9c3856f8…](https://stellar.expert/explorer/testnet/tx/9c3856f8fb7876debef6016a0287aed4a46c236a2c2cb94854cdcce1e0d18905) |

Each contract also had a wasm upload transaction before its deploy: `49a480e3…` for
`zaps-circle` and `c90f6b41…` for `zaps-circle-factory`.

Checks after deploy (read-only): the factory's `get_circle_count` returns `0`, the core
contract's `get_supported_assets` returns `[]`, and a second `initialize` on the core
contract is rejected with error `#23`.

Not deployed on testnet: `zaps-circles`. Its settings struct has to be chosen first.

Mainnet: **not deployed**. Security testing: **not done**.

## Initialisation and first use

`zaps-circle` must have at least one supported asset before any circle can take a
contribution. Create a circle with `create_circle(admin, asset, max_payout)`, where `asset`
is in the supported list, then add members. Example commands against testnet:

```bash
stellar contract invoke --id $ZAPS_CIRCLE_CONTRACT_ID --source-account <admin-identity> --network testnet \
  -- add_supported_asset --admin <ADMIN_ADDRESS> --asset <TOKEN_CONTRACT_ID>
stellar contract invoke --id $ZAPS_CIRCLE_CONTRACT_ID --source-account <admin-identity> --network testnet \
  -- get_supported_assets
```

## Authorisation configuration

| Operation | Who must authorise (`require_auth`) |
|---|---|
| `zaps-circle.initialize` | The admin address. Runs once. |
| `zaps-circle-factory.initialize` | The admin address. Runs once. Needs an initialised circle contract. |
| `zaps-circle.add_supported_asset`, `remove_supported_asset` | The circle admin. |
| `zaps-circle.create_circle` | The admin passed in (must be authorised). |
| Member and approver actions (contribute, request payout, approve, execute) | The acting member or approver. |

Soroban authorisation is enforced on-chain by `require_auth`. The backend's JWT session
is never accepted by the contract. Use a multisig or passkey-backed account for the admin
on mainnet, and keep the admin key out of the backend's environment.

## Backend integration

- **RPC endpoint**: the backend reads `STELLAR_RPC_URL` (default
  `https://soroban-testnet.stellar.org`). Set it to the network under test.
- **Circle contract ids**: the `circles` table has a `contract_address` column
  (migration `20261121000000_create_circles_tables.sql`). Store the id of the circle's
  contract there. The factory id above is the registry contract for newly created circles.
- **Not yet implemented**: no backend code reads the factory or circle ids from
  environment or config today. Wiring that up is a separate change.

## Open items

- Security testing before mainnet: not done.
- Mainnet deployment and release approval: not done.
- `zaps-circles` testnet deployment: not done (settings struct not chosen).
- The 4 aborting auth tests in `zaps-circles` (see above).
- `circle/tests/payout_approval_tests.rs` is an unbuilt draft that targets a crate path
  that does not exist. Auto-discovery is off (`autotests = false` in `circle/Cargo.toml`),
  so it does not run.

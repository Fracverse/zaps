# Split Payments Versioning and Upgrade Policy

The split manager and escrow are long-lived contracts. A WASM upgrade keeps a contract's persistent state at the same address, so every release must preserve the encoding and meaning of live records or include a tested migration. The two contracts must be reviewed and released as a pair because manager calls depend on the escrow's manager address and ABI.

## Version identifiers

Use a semantic application version for the release and a monotonically increasing integer for each contract's persistent storage schema. The schema version is separate for the manager and escrow; an application release may update one, both, or neither.

| Schema version | Manager state | Escrow state | Compatibility rule |
| --- | --- | --- | --- |
| 1 | Admin, split count, supported assets, split records, allocation records and references | Manager address, pinned split accounts, payer deposits, refund markers | Existing keys and value layouts remain unchanged. Treat a deployment without an explicit version marker as version 1. |

The release manifest records the app version, manager schema version, escrow schema version, both WASM SHA-256 hashes, generated contract specs, source commit, network and deployment transaction ids. Do not infer a schema version from a WASM hash.

## Upgrade authorization

Only the manager administrator may approve a manager upgrade. The escrow accepts upgrades only from its configured manager contract; the manager administrator must authorize any manager operation that initiates an escrow upgrade. A backend wallet or ordinary split creator must never have upgrade authority. Production administration should use a multisignature account.

Any upgrade entry point must validate the caller against the stored authority before calling the Soroban deployer. Reject an all-zero WASM hash. Emit the requested hash and keep the release manifest as the human-readable audit record. Contract specs and hashes must be reviewed before the upgrade transaction is signed.

## Storage compatibility and migration

Before an upgrade, compare both old and new contract specs and inventory every storage key and serialized value the new code reads. Preserve existing key names, enum values, and record field meanings. New optional state must have a safe default for older records. Never reuse an old key for a different type or meaning.

If a schema change is unavoidable, include a one-way migration with an explicit source and destination version. The migration must be administrator-authorized, idempotent, bounded so it can run within Soroban resource limits, and safe to retry after a failed transaction. Keep the old read path until all live records have migrated. Do not upgrade while open splits or refundable deposits cannot be read by both versions.

Version 1 records have no separate migration requirement: a version marker can be added with a default of 1 while leaving the split, allocation, escrow, and deposit entries untouched. A deployment tool should first verify the manager and escrow ids, manager binding, and representative open records.

## Upgrade and rollback procedure

1. Run the manager and escrow test suites and build both release WASM files from the reviewed commit.
2. Record both WASM hashes and contract specs, then deploy the exact artifacts to testnet.
3. Verify the escrow still points at the expected manager. Read representative active, funded, cancelled, and expired split records, allocation versions, deposits, and refund markers.
4. Exercise a new split through contribution, settlement, and refund on testnet. Confirm the balances and emitted events match both contracts' storage.
5. Review the results and authorize the mainnet operation with the multisignature release account.

Rollback means upgrading forward to the last known-good WASM. It is allowed only when that WASM can decode every record written by the current version. If the current version has written an incompatible schema, do not reinstall the old WASM; deploy a corrective forward migration instead. Keep previous artifacts available, but never treat artifact availability as evidence that rollback is safe.

## Test limits

Unit tests should cover authorization and storage compatibility. Soroban SDK 20 testutils cannot execute a real `update_current_contract_wasm` operation without a WASM blob, so an actual code-replacement test is not available in this harness. Test the deployer call and rollback on testnet with the release script, and record the transaction ids and resulting storage reads in the release manifest.

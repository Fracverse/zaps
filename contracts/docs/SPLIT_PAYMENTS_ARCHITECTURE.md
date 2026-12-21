# Split Payments Smart Contract Architecture

## Summary

Split Payments uses two long-lived Soroban contracts:

| Contract | Role | Holds tokens? | State |
|---|---|---|---|
| `split_manager` | **Coordination**: what is owed, by whom, by when, and in what state | Never | Creation, allocations and queries implemented |
| `split_escrow` | **Custody**: holds contributed tokens and pays them out | Yes | Designed here, not yet implemented |

One manager serves every split. There is no factory.

## Decision: single manager or factory

| | Single manager | Factory (one contract per split) |
|---|---|---|
| Cost to create | A few storage entries | Contract deployment plus its storage |
| Indexing | One contract's events | Discover and follow every instance |
| Unique ids and duplicate checks | One counter, one lookup | Needs a registry anyway |
| Upgrades | One contract | Every live instance |
| Contention | Creations share a counter; other calls touch only their split's entries | None between splits |
| Effect of a bug | All splits | One split |

**A single manager is the better fit.** Splits are small, numerous and
short-lived, so deploying a contract for each costs more than the isolation is
worth. Circles are different: they are long-lived pools with their own
governance.

The factory's real advantage is limiting the damage from a bug. Keeping custody
in a small, separate escrow contract recovers much of that: a manager bug is
still bounded by the checks the escrow makes for itself (see
[Custody](#custody)).

**Revisit this** if splits gain their own governance or hold large balances for
long periods.

## Data model

| Key | Contract | Value |
|---|---|---|
| `Admin`, `SplitCount` | manager (instance) | Allowlist admin, last id issued |
| `Asset(asset)` | manager | Present when the asset is supported |
| `Split(id)` | manager | Creator, asset, total, method, deadline, status |
| `Allocations(id)` | manager | Ordered `(participant, amount)` list, immutable |
| `Reference(creator, reference)` | manager | Split id |
| `Paid(id, participant)` | manager, planned | Total contributed by the participant |
| `Collected(id)` | manager, planned | Total contributed to the split |
| `Account(id)` | escrow, planned | Pinned asset and payee, balance held |
| `Deposit(id, payer)` | escrow, planned | Refundable amount for the payer |

Allocations are one entry because they are written once and read together.
Contribution totals are one entry per participant so that each payment rewrites
only a small record.

## Lifecycle

```text
            all shares paid            settle
  Active ───────────────────► Funded ─────────► Settled
    │                            │
    │ cancel                     │ cancel
    ├──────────► Cancelled ◄─────┘
    │                └────► refunds
    │ deadline passed
    └──────────► Expired ─► refunds
```

`Settled`, `Cancelled` and `Expired` are final. Refunds do not change the status.

## Operations

### Standardized events

The manager emits one of the following stable event topics only after the
corresponding state change succeeds. Every event includes the split id in its
topics; participant events additionally include the participant address, and
amount-bearing events use base units in the event value.

| Topic | Event value |
|---|---|
| `SplitCreated` | `Split` record |
| `ParticipantAdded`, `ParticipantRemoved` | participant address |
| `AllocationUpdated` | allocation list |
| `ContributionMade`, `PartialContributionMade` | amount |
| `SplitCompleted`, `SplitExpired`, `SplitCancelled` | completion/deadline metadata |
| `EscrowFunded`, `FundsReleased` | funded/released amount |
| `RefundExecuted` | refunded amount |
| `SettlementCompleted` | settlement amount |

Approval governance uses `ApprovalConfigured` and `ApprovalReceived`; these
carry the operation symbol and current threshold/count so indexers can rebuild
approval progress without reading contract storage.

### Creation, participants and allocations (implemented)

`create_split(creator, params) -> id` validates everything, then writes the
record once.

- **Identifiers** come from a counter. Each creator also supplies a 32-byte
  `reference`; reusing it fails with `DuplicateSplit`, so a retried transaction
  cannot create a second split.
- **Participants** are fixed at creation: 1 to 50, with no duplicates. The
  creator is included only if listed. To change participants, cancel and
  recreate.
- **Equal** shares are computed on-chain and rounded to 0.01 of the asset.
  Leftover cents go one each to the earliest participants. The mobile app uses
  the same rule, so users see the amounts that are recorded.
- **Custom** and **Itemized** shares are supplied by the caller. Each must be
  positive, and together they must equal the total.

### Contributions and partial payments (planned)

`contribute(split_id, payer, amount)` on the manager:

1. Requires `payer` authorization, `Active` status and an open deadline.
2. Requires `0 < amount <= allocation - paid`. Partial payments are allowed and
   overpayments are rejected.
3. Updates `Paid` and `Collected`, then calls `split_escrow.deposit`.
4. Emits `contribution_made`, and moves the split to `Funded` once `Collected`
   equals the total.

Individual payments are recorded as events; only running totals are stored.

### Deadlines (planned)

Contributions are accepted while `ledger timestamp <= deadline`. Contracts
cannot wake themselves, so anyone may call `expire(split_id)` after the deadline
to move an `Active` split to `Expired`. A `Funded` split does not expire. A split
without a deadline stays open until it is funded or cancelled.

### Settlement (planned)

Anyone may call `settle(split_id)` on a `Funded` split. This is safe because the
escrow pays only the creator. Partially funded splits cannot be settled.

### Cancellation and refunds (planned)

The creator may call `cancel(split_id)` while the split is `Active` or `Funded`.

After cancellation or expiry, `refund(split_id, payer)` returns that payer's full
deposit to the payer, and anyone may trigger it. Refunds are claimed one payer at
a time, so one failing transfer (for example, a missing trustline) cannot block
the others.

## Custody

`split_escrow` has three entry points: `deposit`, `release` and `refund`. Each
requires authorization from the configured manager contract. `deposit` also
requires the payer's authorization for the token transfer.

The escrow enforces these rules itself, whatever the manager asks for:

- The first deposit pins the split's asset and payee. Later calls must match.
- `release` pays only the pinned payee, and never more than the split holds.
- `refund` pays only the original payer, and never more than they deposited.
- One split's balance can never cover another's.
- State is updated before any token transfer.

There is no admin withdrawal.

## Authorization

| Action | Who must authorize |
|---|---|
| `initialize` | The new admin, once |
| `add_asset`, `remove_asset` | Admin |
| `create_split`, `cancel` | Creator |
| `contribute` | Payer |
| `expire`, `settle`, `refund` | Anyone; outcomes are fixed by state |
| Escrow calls | Manager contract |

The admin cannot change a split, its allocations or its funds.

`initialize` is a separate call from deployment, so deploy and initialize in one
transaction. Otherwise someone else could initialize the contract first.

## Assets

Only allowlisted assets can be used. `add_asset` checks that the address is a
token with 7 decimals. Amounts are integers in base units. Fee-on-transfer and
rebasing tokens must not be allowlisted, because recorded amounts would no longer
match balances. Removing an asset blocks new splits without trapping funds in
existing ones.

## Storage lifetime

Records are extended to about 30 days when written, and again when a query runs
in a submitted transaction. A split that is idle for longer may be archived and
must be restored before use. Before launch, the backend needs a job that extends
open splits, including their escrow entries.

## Relationship to `split_registry`

`split_registry` is an earlier, admin-written list of participants. The manager
does not depend on it: its data is not authorized by the split's creator, is not
checked against a total, and its participant limit is shared across all splits.
It should be retired once nothing uses it.

/**
 * Settlement figures derived from verified payment records (#1306, #1307).
 * Amounts are BigInt stroops: Stellar amounts have 7 decimal places.
 */
import type {
  SplitParticipant,
  SplitPayment,
  SplitPaymentRecord,
} from "../services/splitService";

const ZERO = BigInt(0);
const SCALE = 7;

export function toStroops(amount: number): bigint {
  return BigInt(amount.toFixed(SCALE).replace(".", ""));
}

/** Formats stroops with at least 2 and at most 7 decimals. */
export function formatStroops(stroops: bigint, asset: string): string {
  const digits = (stroops < ZERO ? -stroops : stroops)
    .toString()
    .padStart(SCALE + 1, "0");
  const whole = digits.slice(0, -SCALE).replace(/\B(?=(\d{3})+$)/g, ",");
  const fraction = digits.slice(-SCALE).replace(/0{1,5}$/, "");
  return `${stroops < ZERO ? "-" : ""}${whole}.${fraction} ${asset}`;
}

export type SettlementState = "paid" | "partial" | "unpaid" | "overpaid";

export interface SettlementRow {
  participant: SplitParticipant;
  /** False when the viewer may not see this participant's figures. */
  visible: boolean;
  assigned: bigint;
  paid: bigint;
  outstanding: bigint;
  overpaid: bigint;
  state: SettlementState;
  records: SplitPaymentRecord[];
}

export interface Settlement {
  rows: SettlementRow[];
  total: bigint;
  paid: bigint;
  outstanding: bigint;
  overpaid: bigint;
  /** The records the viewer can see agree with the server's figures. */
  reconciled: boolean;
  complete: boolean;
}

function isVerified(record: SplitPaymentRecord, asset: string): boolean {
  return (
    record.status.toLowerCase() === "confirmed" &&
    !!record.tx_hash &&
    record.asset === asset
  );
}

/** O(P + T) time and space for P participants and T records. */
export function computeSettlement(
  split: SplitPayment,
  records: SplitPaymentRecord[]
): Settlement {
  const isCreator = !!split.is_creator;
  const byPayer = new Map<string, SplitPaymentRecord[]>();
  const seen = new Set<string>();
  let recorded = ZERO;

  for (const record of records) {
    if (!isVerified(record, split.asset)) continue;
    const hash = record.tx_hash!.toLowerCase();
    if (seen.has(hash)) continue;
    seen.add(hash);
    recorded += toStroops(record.amount);
    const list = byPayer.get(record.payer_address);
    if (list) list.push(record);
    else byPayer.set(record.payer_address, [record]);
  }

  let outstanding = ZERO;
  let overpaid = ZERO;
  let reconciled = true;

  const rows = split.participants.map((participant): SettlementRow => {
    const visible = isCreator || !!participant.is_current_user;
    const own = visible ? (byPayer.get(participant.address) ?? []) : [];
    const assigned = toStroops(participant.amount);
    const paid = own.reduce((sum, r) => sum + toStroops(r.amount), ZERO);
    const due = assigned > paid ? assigned - paid : ZERO;
    const extra = paid > assigned ? paid - assigned : ZERO;
    if (visible) {
      outstanding += due;
      overpaid += extra;
      if (
        participant.amount_paid !== undefined &&
        toStroops(participant.amount_paid) !== paid
      ) {
        reconciled = false;
      }
    }
    const state =
      extra > ZERO
        ? "overpaid"
        : due === ZERO
          ? "paid"
          : paid > ZERO
            ? "partial"
            : "unpaid";
    return {
      participant,
      visible,
      assigned,
      paid,
      outstanding: due,
      overpaid: extra,
      state,
      records: own,
    };
  });

  const total = toStroops(split.total_amount);
  let paid = recorded;
  if (isCreator) {
    // Money from a payer who is not a participant also breaks reconciliation.
    if (recorded !== toStroops(split.amount_paid)) reconciled = false;
  } else {
    // A participant cannot see other people's records, so totals come from the server.
    paid = toStroops(split.amount_paid);
    outstanding = total > paid ? total - paid : ZERO;
  }

  const complete =
    reconciled &&
    split.status !== "cancelled" &&
    (isCreator
      ? rows.length > 0 && outstanding === ZERO
      : split.status === "completed");

  return { rows, total, paid, outstanding, overpaid, reconciled, complete };
}

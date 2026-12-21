import type { SplitPayment } from "../services/splitService";
import {
  formatStroops,
  type Settlement,
  type SettlementRow,
} from "./splitSettlement";

/** A participant's name as the split's privacy setting allows this viewer to see it. */
export function participantLabel(
  split: SplitPayment,
  row: SettlementRow,
  index: number
): string {
  if (!row.visible && split.privacy_mode === "creator_and_participant") {
    return `Participant ${index + 1}`;
  }
  const { username, address } = row.participant;
  return username || `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** When the split completed, or null if the viewer's data cannot tell. */
export function completionDate(
  split: SplitPayment,
  settlement: Settlement
): string | null {
  if (split.completed_at) return split.completed_at;
  if (!split.is_creator) return null;
  let latest: string | null = null;
  for (const row of settlement.rows) {
    for (const { confirmed_at } of row.records) {
      if (
        confirmed_at &&
        (!latest || Date.parse(confirmed_at) > Date.parse(latest))
      ) {
        latest = confirmed_at;
      }
    }
  }
  return latest;
}

/** Plain-text receipt for sharing. A shareable-summary split exports totals only. */
export function buildReceiptText(
  split: SplitPayment,
  settlement: Settlement
): string {
  const fmt = (v: bigint) => formatStroops(v, split.asset);
  const date = completionDate(split, settlement);
  const lines = [
    "Zaps split payment receipt",
    `Expense: ${split.title}`,
    `Total: ${fmt(settlement.total)}`,
    `Paid: ${fmt(settlement.paid)}`,
    `Completed: ${date ? new Date(date).toLocaleDateString() : "Date unavailable"}`,
    `Participants: ${split.participants.length}`,
  ];
  if (split.privacy_mode === "shareable_summary") return lines.join("\n");

  lines.push(`Creator: ${split.creator_username || split.creator_address}`, "");
  settlement.rows.forEach((row, i) => {
    const label = participantLabel(split, row, i);
    if (!row.visible) {
      lines.push(`${label}: amounts private`);
      return;
    }
    lines.push(
      `${label}: allocated ${fmt(row.assigned)}, paid ${fmt(row.paid)}`
    );
    for (const record of row.records) lines.push(`  Tx ${record.tx_hash}`);
  });
  return lines.join("\n");
}

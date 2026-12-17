export interface BillItem {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  participantIds: string[];
}

const toCents = (amount: number) => Math.round(amount * 100);

/** Line subtotal (quantity x unit price) in cents. Invalid input counts as 0. */
export function itemSubtotalCents(item: BillItem): number {
  if (!(item.quantity > 0) || !(item.unitPrice >= 0)) return 0;
  return toCents(item.quantity * item.unitPrice);
}

/**
 * Divides `cents` across `ids` by `weights`. Leftover cents from rounding go
 * to the largest remainders first (ties keep list order), so the parts always
 * add up to exactly `cents`.
 */
function allocate(cents: number, ids: string[], weights: number[]): Record<string, number> {
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const out: Record<string, number> = {};
  if (ids.length === 0 || totalWeight <= 0) return out;
  const exact = weights.map((w) => (cents * w) / totalWeight);
  const floors = exact.map(Math.floor);
  let leftover = cents - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, i) => ({ i, r: v - floors[i] }))
    .sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of order) {
    if (leftover <= 0) break;
    floors[i] += 1;
    leftover -= 1;
  }
  ids.forEach((id, i) => (out[id] = (out[id] ?? 0) + floors[i]));
  return out;
}

export interface SplitResult {
  /** Per-participant share in cents, including adjustments. */
  shares: Record<string, number>;
  itemsTotalCents: number;
  /** Items total plus adjustments. Equals the sum of `shares` once every item is assigned. */
  billTotalCents: number;
  /** Cents of items with nobody assigned, which are left out of `shares`. */
  unassignedCents: number;
}

/**
 * Splits itemised bill items between participants. Each item is shared
 * equally by its assigned participants. `adjustmentCents` (tax, tip, fees or
 * a discount when negative) is spread in proportion to each person's items.
 */
export function splitBill(
  items: BillItem[],
  participantIds: string[],
  adjustmentCents = 0,
): SplitResult {
  const shares: Record<string, number> = Object.fromEntries(participantIds.map((id) => [id, 0]));
  let itemsTotalCents = 0;
  let unassignedCents = 0;

  for (const item of items) {
    const cents = itemSubtotalCents(item);
    itemsTotalCents += cents;
    const owners = item.participantIds.filter((id) => id in shares);
    if (owners.length === 0) {
      unassignedCents += cents;
      continue;
    }
    const parts = allocate(cents, owners, owners.map(() => 1));
    for (const id of owners) shares[id] += parts[id];
  }

  const assigned = itemsTotalCents - unassignedCents;
  if (adjustmentCents !== 0 && assigned > 0) {
    const ids = participantIds.filter((id) => shares[id] > 0);
    const sign = adjustmentCents < 0 ? -1 : 1;
    const parts = allocate(Math.abs(adjustmentCents), ids, ids.map((id) => shares[id]));
    for (const id of ids) shares[id] += sign * parts[id];
  }

  return {
    shares,
    itemsTotalCents,
    billTotalCents: itemsTotalCents + adjustmentCents,
    unassignedCents,
  };
}

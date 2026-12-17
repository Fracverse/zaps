import { BillItem, itemSubtotalCents, splitBill } from "../src/utils/billSplit";

const item = (id: string, quantity: number, unitPrice: number, participantIds: string[]): BillItem => ({
  id, name: id, quantity, unitPrice, participantIds,
});
const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

describe("billSplit", () => {
  it("computes item subtotals in cents", () => {
    expect(itemSubtotalCents(item("a", 3, 2.5, []))).toBe(750);
    expect(itemSubtotalCents(item("b", 0, 10, []))).toBe(0);
    expect(itemSubtotalCents(item("c", 1, NaN, []))).toBe(0);
  });

  it("divides a shared item so the parts add up to its subtotal", () => {
    const r = splitBill([item("pizza", 1, 10, ["ann", "bo", "cy"])], ["ann", "bo", "cy"]);
    expect(r.shares).toEqual({ ann: 334, bo: 333, cy: 333 });
    expect(sum(r.shares)).toBe(1000);
  });

  it("spreads adjustments in proportion to each person's items", () => {
    const r = splitBill([item("steak", 1, 30, ["ann"]), item("salad", 1, 10, ["bo"])], ["ann", "bo"], 401);
    expect(r.shares).toEqual({ ann: 3301, bo: 1100 });
    expect(sum(r.shares)).toBe(r.billTotalCents);
  });

  it("reports unassigned items and ignores removed participants", () => {
    const r = splitBill([item("wine", 2, 5, []), item("bread", 1, 4, ["gone"])], ["ann"]);
    expect(r.unassignedCents).toBe(1400);
    expect(r.shares).toEqual({ ann: 0 });
  });
});

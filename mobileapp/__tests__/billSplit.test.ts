import { BillItem, itemSubtotalCents, parseAmountToCents, splitBill, splitEqually } from "../src/utils/billSplit";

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

  it("splits a bill equally and recalculates as participants change", () => {
    const ids = ["a", "b", "c", "d", "e"];
    expect(splitEqually(5000000, ids)).toEqual({ a: 1000000, b: 1000000, c: 1000000, d: 1000000, e: 1000000 });
    expect(splitEqually(5000000, ids.slice(0, 4)).a).toBe(1250000);
    expect(splitEqually(5000000, [])).toEqual({});
  });

  it("never loses or creates cents in an equal split", () => {
    expect(splitEqually(1000, ["a", "b", "c"])).toEqual({ a: 334, b: 333, c: 333 });
    for (const total of [1, 99, 1001, 4999999, 123456789]) {
      for (let n = 1; n <= 50; n++) {
        const shares = splitEqually(total, Array.from({ length: n }, (_, i) => `p${i}`));
        const values = Object.values(shares);
        expect(sum(shares)).toBe(total);
        expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("parses typed amounts strictly", () => {
    expect(parseAmountToCents("50,000")).toBe(5000000);
    expect(parseAmountToCents("12.5")).toBe(1250);
    expect(parseAmountToCents(".5")).toBe(50);
    for (const bad of ["", ".", "abc", "12abc", "1.234", "-5", "5,00"]) {
      expect(parseAmountToCents(bad)).toBeNull();
    }
  });
});

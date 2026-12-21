import type {
  SplitPayment,
  SplitPaymentRecord,
} from "../src/services/splitService";
import {
  filterByCategory,
  normalizeCategory,
} from "../src/utils/splitCategory";
import { parseDeadline, timeRemaining } from "../src/utils/splitDeadline";
import {
  computeSettlement,
  formatStroops,
  toStroops,
} from "../src/utils/splitSettlement";
import { buildReceiptText, completionDate } from "../src/utils/splitReceipt";

const split = (over: Partial<SplitPayment> = {}): SplitPayment => ({
  id: "s1",
  title: "Dinner",
  description: "",
  total_amount: 0.3,
  asset: "USDC",
  category: "Travel",
  deadline: null,
  status: "completed",
  split_method: "equal",
  creator_address: "GCREATOR",
  creator_username: "ada",
  participants: [
    {
      address: "GAAA",
      username: "bola",
      amount: 0.1,
      paid: true,
      amount_paid: 0.1,
    },
    {
      address: "GBBB",
      username: "chi",
      amount: 0.2,
      paid: true,
      amount_paid: 0.2,
    },
  ],
  amount_paid: 0.3,
  remaining_balance: 0,
  created_at: "2026-01-01T00:00:00Z",
  is_creator: true,
  privacy_mode: "participants_only",
  ...over,
});

const record = (
  id: string,
  payer: string,
  amount: number,
  over: Partial<SplitPaymentRecord> = {}
) => ({
  id,
  payer_address: payer,
  amount,
  asset: "USDC",
  status: "confirmed",
  tx_hash: `hash-${id}`,
  confirmed_at: `2026-02-0${id}T00:00:00Z`,
  ...over,
});

const records = [record("1", "GAAA", 0.1), record("2", "GBBB", 0.2)];

describe("categories (#1305)", () => {
  it("normalizes legacy values and filters", () => {
    expect(normalizeCategory("Rent")).toBe("Rent & Utilities");
    expect(normalizeCategory("")).toBe("Other");
    const items = [{ category: "Utilities" }, { category: "Travel" }];
    expect(filterByCategory(items, "Rent & Utilities")).toEqual([items[0]]);
    expect(filterByCategory(items, null)).toBe(items);
  });
});

describe("deadlines (#1301)", () => {
  const now = new Date(2026, 5, 15, 12, 0);

  it("accepts today and future dates, and blank", () => {
    expect(parseDeadline("2026-06-15", now).ok).toBe(true);
    expect(parseDeadline(" ", now)).toEqual({ ok: true, deadline: null });
  });

  it("rejects past, impossible and malformed dates", () => {
    for (const input of [
      "2026-06-14",
      "2026-02-30",
      "2027-13-01",
      "15/06/2027",
    ]) {
      expect(parseDeadline(input, now).ok).toBe(false);
    }
  });

  it("describes the remaining time", () => {
    const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
    expect(timeRemaining(at(90_000_000), now)).toBe("1d 1h left");
    expect(timeRemaining(at(30_000), now)).toBe("1m left");
    expect(timeRemaining(at(-1), now)).toBe("Overdue");
  });
});

describe("settlement (#1307)", () => {
  it("is exact with decimals that floats get wrong", () => {
    const result = computeSettlement(split(), records);
    expect(result.paid).toBe(toStroops(0.3));
    expect(result.complete).toBe(true);
    expect(formatStroops(toStroops(1234.5), "XLM")).toBe("1,234.50 XLM");
    expect(formatStroops(BigInt(1), "XLM")).toBe("0.0000001 XLM");
  });

  it("ignores unverified, other-asset and duplicate records", () => {
    const result = computeSettlement(split(), [
      ...records,
      record("3", "GAAA", 5, { status: "pending" }),
      record("4", "GAAA", 5, { asset: "XLM" }),
      record("5", "GAAA", 5, { tx_hash: null }),
      record("6", "GAAA", 0.1, { tx_hash: "HASH-1" }),
    ]);
    expect(result.paid).toBe(toStroops(0.3));
  });

  it("identifies overpaid and outstanding without netting them", () => {
    const participants = [
      { address: "GAAA", username: "bola", amount: 0.1, paid: true },
      { address: "GBBB", username: "chi", amount: 0.2, paid: false },
    ];
    const result = computeSettlement(
      split({ participants, amount_paid: 0.15, status: "active" }),
      [record("1", "GAAA", 0.15)]
    );
    expect(result.rows.map((r) => r.state)).toEqual(["overpaid", "unpaid"]);
    expect(result.overpaid).toBe(toStroops(0.05));
    expect(result.outstanding).toBe(toStroops(0.2));
    expect(result.complete).toBe(false);
  });

  it("does not mark complete when records disagree with balances", () => {
    const result = computeSettlement(split(), [records[0]]);
    expect(result.reconciled).toBe(false);
    expect(result.complete).toBe(false);
  });
});

describe("receipts and privacy (#1306)", () => {
  const asParticipant = (privacy_mode: SplitPayment["privacy_mode"]) => {
    const base = split({ is_creator: false, privacy_mode });
    base.participants[0].is_current_user = true;
    return base;
  };

  it("lists each contribution and transaction for the creator", () => {
    const data = split();
    const settlement = computeSettlement(data, records);
    const text = buildReceiptText(data, settlement);
    expect(text).toContain("bola: allocated 0.10 USDC, paid 0.10 USDC");
    expect(text).toContain("Tx hash-2");
    expect(completionDate(data, settlement)).toBe(records[1].confirmed_at);
  });

  it("hides other participants from a participant", () => {
    const data = asParticipant("creator_and_participant");
    const text = buildReceiptText(data, computeSettlement(data, records));
    expect(text).toContain("Participant 2: amounts private");
    expect(text).not.toContain("chi");
    expect(text).not.toContain("hash-2");
    expect(text).toContain("Date unavailable");
  });

  it("exports totals only for a shareable summary", () => {
    const data = split({ privacy_mode: "shareable_summary" });
    const text = buildReceiptText(data, computeSettlement(data, records));
    expect(text).toContain("Total: 0.30 USDC");
    expect(text).not.toContain("bola");
    expect(text).not.toContain("hash-");
  });
});

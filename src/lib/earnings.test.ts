import { describe, expect, test } from "bun:test";
import { summariseEarnings, type EarningsOrder } from "./earnings";

const order = (status: string, items: number, extra: Partial<EarningsOrder> = {}) =>
  ({
    status,
    created_at: "2026-12-01T10:00:00Z",
    items_total_kobo: items,
    delivery_fee_kobo: 0,
    delivery_method: "courier",
    ...extra,
  }) as EarningsOrder;

describe("summariseEarnings", () => {
  test("splits total into collected, sending and held", () => {
    const e = summariseEarnings(
      [
        order("delivered", 100_000), // 95_500 to the seller
        order("delivered", 200_000), // 191_000
        order("shipped", 100_000), // held
        order("paid", 100_000), // held
        order("declined", 100_000), // refunded: not counted
        order("awaiting_payment", 100_000), // not paid: not counted
      ],
      [
        { status: "paid", amount_kobo: 95_500 },
        { status: "owed", amount_kobo: 191_000 },
      ],
    );
    expect(e.totalKobo).toBe(95_500 * 4 + 95_500);
    expect(e.totalOrders).toBe(4);
    expect(e.collectedKobo).toBe(95_500);
    expect(e.sendingKobo).toBe(191_000);
    expect(e.heldKobo).toBe(191_000);
    expect(e.heldOrders).toBe(2);
    expect(e.nextPayoutKobo).toBe(382_000);
  });

  test("counts the seller's own delivery fee", () => {
    const e = summariseEarnings(
      [order("paid", 100_000, { delivery_fee_kobo: 2_000, delivery_method: "flat" })],
      [],
    );
    // 95_500 on the items + 1_970 on their own delivery (less Paystack's 1.5%)
    expect(e.heldKobo).toBe(97_470);
  });

  test("an empty store is all zeros", () => {
    expect(summariseEarnings([], [])).toEqual({
      totalKobo: 0,
      totalOrders: 0,
      collectedKobo: 0,
      sendingKobo: 0,
      heldKobo: 0,
      heldOrders: 0,
      nextPayoutKobo: 0,
    });
  });
});

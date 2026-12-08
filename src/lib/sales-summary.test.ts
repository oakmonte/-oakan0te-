import { expect, test } from "bun:test";
import { lagosDate, summariseSales } from "./sales-summary";
import { sellerPayoutKobo } from "./self-delivery";

const order = (created_at: string, items = 1_000_000) => ({
  created_at,
  items_total_kobo: items,
  delivery_fee_kobo: 200_000,
  delivery_method: "courier",
});

test("days are Lagos calendar days", () => {
  expect(lagosDate("2026-12-06T23:30:00Z")).toBe("2026-12-07");
  expect(lagosDate("2026-12-06T22:59:00Z")).toBe("2026-12-06");
});

test("buckets per day, zero days kept, seller's share counted", () => {
  const now = new Date("2026-12-07T10:00:00Z");
  const s = summariseSales(
    [order("2026-12-07T08:00:00Z"), order("2026-12-07T09:00:00Z"), order("2026-12-05T12:00:00Z")],
    7,
    now,
  );
  const share = sellerPayoutKobo({
    itemsKobo: 1_000_000,
    deliveryKobo: 200_000,
    deliveryMethod: "courier",
  });
  expect(s.days).toHaveLength(7);
  expect(s.days[6]).toEqual({ date: "2026-12-07", kobo: share * 2, orders: 2 });
  expect(s.days[4]).toEqual({ date: "2026-12-05", kobo: share, orders: 1 });
  expect(s.days[0].date).toBe("2026-12-01");
  expect(s.totalOrders).toBe(3);
  expect(s.totalKobo).toBe(share * 3);
});

test("orders older than the window still count toward the total", () => {
  const s = summariseSales([order("2025-01-01T00:00:00Z")], 7, new Date("2026-12-07T10:00:00Z"));
  expect(s.totalOrders).toBe(1);
  expect(s.days.every((d) => d.orders === 0)).toBe(true);
});

test("a mixed order counts the seller's own delivery fee", () => {
  const now = new Date("2026-12-07T10:00:00Z");
  const plain = summariseSales([order("2026-12-07T08:00:00Z")], 7, now);
  const mixed = summariseSales(
    [{ ...order("2026-12-07T08:00:00Z"), seller_delivery_kobo: 50_000 }],
    7,
    now,
  );
  // Theirs less Paystack's 1.5%, like the payout.
  expect(mixed.totalKobo - plain.totalKobo).toBe(Math.floor(50_000 * 0.985));
});

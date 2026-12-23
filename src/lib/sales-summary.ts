import { sellerPayoutKobo } from "./self-delivery";

// A seller's sales for the dashboard: an all-time total and one figure per day
// for the chart. Money is what the SELLER gets (sellerPayoutKobo, the same sum
// the payout sends), not what the buyer paid -- that is the number a seller
// means by "my sales".
//
// Counted: orders whose money came in and stayed -- paid (to ship), shipped,
// delivered. Not counted: unpaid, declined (refunded) and cancelled ones.

export const SALE_STATUSES = ["paid", "shipped", "delivered"] as const;

export type SaleOrder = {
  created_at: string;
  items_total_kobo: number;
  delivery_fee_kobo: number;
  delivery_method: string | null;
  /** The seller's own-delivery part of a mixed order (product-delivery.ts). */
  seller_delivery_kobo?: number | null;
  /** Commission their invite credit covered (referrals.ts). */
  commission_credit_kobo?: number | null;
};

export type SalesDay = { date: string; kobo: number; orders: number };
export type SalesSummary = {
  totalKobo: number;
  totalOrders: number;
  /** Oldest first, one entry per calendar day (Lagos time), ending today,
   *  zero days included so the chart's spacing is true. */
  days: SalesDay[];
};

/** YYYY-MM-DD in Lagos time (UTC+1 all year, no daylight saving). */
export function lagosDate(iso: string | number | Date): string {
  const t = new Date(iso).getTime() + 60 * 60 * 1000;
  return new Date(t).toISOString().slice(0, 10);
}

export function summariseSales(
  orders: SaleOrder[],
  dayCount: number,
  now: Date = new Date(),
): SalesSummary {
  const days: SalesDay[] = [];
  const index = new Map<string, number>();
  const today = new Date(`${lagosDate(now)}T00:00:00Z`).getTime();
  for (let i = dayCount - 1; i >= 0; i--) {
    const date = new Date(today - i * 86_400_000).toISOString().slice(0, 10);
    index.set(date, days.length);
    days.push({ date, kobo: 0, orders: 0 });
  }

  let totalKobo = 0;
  for (const o of orders) {
    const kobo = sellerPayoutKobo({
      itemsKobo: o.items_total_kobo,
      deliveryKobo: o.delivery_fee_kobo,
      deliveryMethod: o.delivery_method,
      sellerDeliveryKobo: o.seller_delivery_kobo,
      commissionCreditKobo: o.commission_credit_kobo,
    });
    totalKobo += kobo;
    const at = index.get(lagosDate(o.created_at));
    if (at !== undefined) {
      days[at].kobo += kobo;
      days[at].orders += 1;
    }
  }
  return { totalKobo, totalOrders: orders.length, days };
}

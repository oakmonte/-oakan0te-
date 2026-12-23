import { SALE_STATUSES, type SaleOrder } from "./sales-summary";
import { sellerPayoutKobo } from "./self-delivery";

// The money side of a store, for the Finance page. All of it is what the
// SELLER gets (sellerPayoutKobo, after Oakmonte's 4.5%), the same sum the
// payout sends and the Sales chart shows.
//
// - total:     every order whose money came in and stayed (SALE_STATUSES).
// - collected: payouts that reached the seller's bank (payout_ledger "paid").
// - next payout, in two parts:
//     sending -- delivered, ledger row written, transfer not settled yet
//                ("owed": in flight, or failed and waiting on a retry);
//     held    -- paid or shipped orders. Oakmonte holds the money until
//                delivery is confirmed (or AUTO_RELEASE_DAYS after it's on
//                the way: collected by the courier, or sent by the seller).

export type EarningsOrder = SaleOrder & { status: string };
export type EarningsLedgerRow = { status: string; amount_kobo: number };

export type Earnings = {
  totalKobo: number;
  totalOrders: number;
  collectedKobo: number;
  sendingKobo: number;
  heldKobo: number;
  heldOrders: number;
  nextPayoutKobo: number;
};

const HELD = new Set(["paid", "shipped"]);
const SALE = new Set<string>(SALE_STATUSES);

export function summariseEarnings(orders: EarningsOrder[], ledger: EarningsLedgerRow[]): Earnings {
  let totalKobo = 0;
  let totalOrders = 0;
  let heldKobo = 0;
  let heldOrders = 0;
  for (const o of orders) {
    if (!SALE.has(o.status)) continue;
    const kobo = sellerPayoutKobo({
      itemsKobo: o.items_total_kobo,
      deliveryKobo: o.delivery_fee_kobo,
      deliveryMethod: o.delivery_method,
      sellerDeliveryKobo: o.seller_delivery_kobo,
      commissionCreditKobo: o.commission_credit_kobo,
    });
    totalKobo += kobo;
    totalOrders++;
    if (HELD.has(o.status)) {
      heldKobo += kobo;
      heldOrders++;
    }
  }

  let collectedKobo = 0;
  let sendingKobo = 0;
  for (const row of ledger) {
    if (row.status === "paid") collectedKobo += row.amount_kobo;
    else if (row.status === "owed") sendingKobo += row.amount_kobo;
  }

  return {
    totalKobo,
    totalOrders,
    collectedKobo,
    sendingKobo,
    heldKobo,
    heldOrders,
    nextPayoutKobo: sendingKobo + heldKobo,
  };
}

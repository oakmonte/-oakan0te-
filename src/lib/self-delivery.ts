import { COMMISSION_RATE, PAYSTACK_RATE } from "@/lib/pricing-fees";

// A paid order goes out one of two ways, the seller's choice on the order
// screen: Oakmonte books the courier the buyer picked at checkout (Shipbubble),
// or the seller delivers it themselves. Checkout always quotes a courier, so the
// buyer's delivery fee is the courier's price either way.
//
// A seller-delivered order is stored as delivery_method 'flat' -- the value the
// schema (20261007120000_orders_checkout.sql) reserved for delivery the seller
// handles -- so no migration was needed. Read it through isSelfDelivered, never
// by comparing to the string, so the meaning lives in one place.

/** Days after the courier collected a quiet order before it's released to the
 *  seller, and before staff look at one nobody can vouch for
 *  (delivery-release.server.ts). Here so client screens can say it too. */
export const AUTO_RELEASE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const daysSince = (at: string, now: Date) => (now.getTime() - Date.parse(at)) / DAY_MS;

/** Where a sent order stands when nobody has confirmed it arrived. */
export type SentOrder = {
  /** The seller carries all of it, or some pieces of a mixed order
   *  (product-delivery.ts). */
  sellerCarries: boolean;
  sentAt: string;
  /** When the courier itself (Shipbubble) reported collecting it. */
  collectedAt: string | null;
};

/** Whether a sent order is released without anyone confirming it. Only the
 *  courier's own pickup report starts this clock. "It's on its way" and the
 *  pickup PIN are the seller's word: until 2026-12-24 either one paid them
 *  after 7 days, parcel or no parcel. */
export function autoReleaseDue(order: SentOrder, now: Date): boolean {
  if (order.sellerCarries || !order.collectedAt) return false;
  return daysSince(order.collectedAt, now) >= AUTO_RELEASE_DAYS;
}

/** Whether staff should settle a sent order: a week on, nobody has confirmed
 *  it and no clock will pay it -- or the clock should have, and didn't. */
export function needsHandCheck(order: SentOrder, now: Date): boolean {
  if (daysSince(order.sentAt, now) < AUTO_RELEASE_DAYS) return false;
  if (order.sellerCarries || !order.collectedAt) return true;
  return daysSince(order.collectedAt, now) >= AUTO_RELEASE_DAYS + 1;
}

/** The day a buyer is asked whether a sent order arrived. */
export const ASK_BUYER_DAY = 5;

/** Whether to ask the buyer today. The cron runs once a day, so the window
 *  [5, 6) days matches one run. */
export function askBuyerDue(order: SentOrder, now: Date): boolean {
  const from = order.sellerCarries || !order.collectedAt ? order.sentAt : order.collectedAt;
  return Math.floor(daysSince(from, now)) === ASK_BUYER_DAY;
}

/** orders.delivery_method for an order the seller delivers themselves. */
export const SELF_DELIVERY_METHOD = "flat" as const;

export function isSelfDelivered(deliveryMethod: string | null | undefined): boolean {
  return deliveryMethod === SELF_DELIVERY_METHOD;
}

// A seller delivering it themselves can ask the buyer for more delivery money
// than checkout charged (a far address, a bulky parcel). That is a second
// Paystack payment on the same order: an order_payments row whose reference
// starts with TOP_UP_PREFIX. Once it settles, its amount is added to the
// order's delivery_fee_kobo and total_kobo, so the payout and refunds see it.
// It is never "the" payment of the order (see loadOrderPayment).

// Paystack takes only letters, digits, "-", "." and "=" in a reference
// (paystackReferenceOk), hence "-" and "." here, never "_".
export const TOP_UP_PREFIX = "dlv-";
/** Naira, whole. Low enough to catch a slipped extra zero. */
export const TOP_UP_MIN_NAIRA = 100;
export const TOP_UP_MAX_NAIRA = 200_000;

export function isTopUpReference(reference: string | null | undefined): boolean {
  return !!reference && reference.startsWith(TOP_UP_PREFIX);
}

/** A fresh reference for one Paystack attempt at a top-up. Each "Pay" tap gets
 *  its own: Paystack refuses to initialise the same reference twice. */
export function topUpReference(orderId: string): string {
  return `${TOP_UP_PREFIX}${orderId}.${crypto.randomUUID().slice(0, 8)}`;
}

/** The order a top-up reference belongs to, or null. */
export function orderIdFromTopUp(reference: string): string | null {
  if (!isTopUpReference(reference)) return null;
  // The order id is a UUID (hyphens, no dots), so the first "." ends it.
  const id = reference.slice(TOP_UP_PREFIX.length).split(".")[0];
  return id || null;
}

/** Validates a seller's extra-fee entry (naira) and returns kobo, or an error. */
export function parseTopUpNaira(
  raw: unknown,
): { ok: true; kobo: number } | { ok: false; error: string } {
  const n = typeof raw === "number" ? raw : Number(String(raw ?? "").replace(/[,\s₦]/g, ""));
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    return { ok: false, error: "Enter a whole naira amount." };
  }
  if (n < TOP_UP_MIN_NAIRA) {
    return { ok: false, error: `Ask for at least ₦${TOP_UP_MIN_NAIRA.toLocaleString()}.` };
  }
  if (n > TOP_UP_MAX_NAIRA) {
    return { ok: false, error: `That's more than ₦${TOP_UP_MAX_NAIRA.toLocaleString()}.` };
  }
  return { ok: true, kobo: n * 100 };
}

/** Oakmonte's commission on an order's items, in kobo: the most credit from
 *  inviting sellers (referrals.ts) can give back on it. */
export function commissionKobo(itemsKobo: number): number {
  return Math.floor(itemsKobo * COMMISSION_RATE);
}

/** The seller's payout for a delivered order, in kobo. The items less 4.5%
 *  (Oakmonte's commission + Paystack). The delivery fee is the courier's money
 *  on a courier order; when the seller delivered it themselves it is theirs,
 *  less only Paystack's 1.5% (Oakmonte takes no commission on delivery).
 *  On a courier order where the seller delivers some pieces themselves
 *  (product-delivery.ts), their part of the fee (orders.seller_delivery_kobo)
 *  is theirs on the same terms.
 *  Commission their invite credit covered comes back to them.
 *  Rounded down to the kobo -- never pay out more than was taken. */
export function sellerPayoutKobo(order: {
  itemsKobo: number;
  deliveryKobo: number;
  deliveryMethod: string | null | undefined;
  sellerDeliveryKobo?: number | null;
  commissionCreditKobo?: number | null;
}): number {
  const items = order.itemsKobo * (1 - COMMISSION_RATE - PAYSTACK_RATE);
  const theirs = isSelfDelivered(order.deliveryMethod)
    ? order.deliveryKobo
    : Math.min(order.sellerDeliveryKobo ?? 0, order.deliveryKobo);
  const delivery = theirs * (1 - PAYSTACK_RATE);
  return Math.floor(items + delivery) + (order.commissionCreditKobo ?? 0);
}

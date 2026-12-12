// Booking a courier buys a Shipbubble label from Oakmonte's wallet, and that
// purchase can't be made conditional. So the ship route claims the order first
// by writing a placeholder into orders.shipbubble_order_id ("booking:<ms>"),
// compare-and-set on it being empty: a double tap, or two devices at once,
// find it taken and buy nothing. The real Shipbubble id replaces it once the
// label is bought; a failed purchase clears it again.
//
// Everything that reads shipbubble_order_id as "booked" (decline,
// self-delivery, the rider page) correctly sees a claim as "being booked". A
// claim left behind by a crashed request goes stale after CLAIM_TTL_MS, and
// the seller can book again.

export const CLAIM_PREFIX = "booking:";
/** A booking whose outcome nobody knows: the label call timed out or failed
 *  oddly after Shipbubble may have charged, or the label came back with no
 *  id, or it was bought and couldn't be saved. Never goes stale -- booking
 *  again could buy a second label -- so staff match it up with Shipbubble by
 *  hand (orderIsUnconfirmed). */
export const UNCONFIRMED_PREFIX = "unconfirmed:";

export function unconfirmedBooking(detail: string | number = Date.now()): string {
  return `${UNCONFIRMED_PREFIX}${detail}`;
}

export function isUnconfirmedBooking(id: string | null | undefined): boolean {
  return !!id && id.startsWith(UNCONFIRMED_PREFIX);
}

/** Whether a failed label call may still have bought a label. Only a clear
 *  4xx refusal from Shipbubble means nothing was bought. */
export function labelOutcomeUnknown(upstreamStatus: number | undefined): boolean {
  return !(typeof upstreamStatus === "number" && upstreamStatus >= 400 && upstreamStatus < 500);
}
export const CLAIM_TTL_MS = 2 * 60 * 1000;

export function bookingClaim(now = Date.now()): string {
  return `${CLAIM_PREFIX}${now}`;
}

export function isBookingClaim(id: string | null | undefined): boolean {
  return !!id && id.startsWith(CLAIM_PREFIX);
}

/** A claim old enough that its request must have died. */
export function isStaleClaim(id: string | null | undefined, now = Date.now()): boolean {
  if (!isBookingClaim(id)) return false;
  const at = Number(id!.slice(CLAIM_PREFIX.length));
  return !Number.isFinite(at) || now - at > CLAIM_TTL_MS;
}

/** What a seller's screens should treat as the courier booking: a claim in
 *  progress shows as booked, a stale one as not booked at all. */
export function visibleBooking(id: string | null | undefined, now = Date.now()): string | null {
  if (!id) return null;
  if (isStaleClaim(id, now)) return null;
  return id;
}

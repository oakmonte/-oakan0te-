// Paid orders the seller hasn't sent yet. Nothing refunds them automatically
// (Diadem, 2026-12-10): Oakmonte decides by hand. These rules only make sure
// no such order is forgotten:
//
//   day 2 and day 4  -- the seller is reminded (the daily cron, nudgeDue).
//   day 5            -- the order joins staff's "Waiting to be sent" list
//                       (/staff/disputes), oldest first.
//   day 7            -- the buyer may ask for their money back; that puts the
//                       order at the top of the staff list. It refunds nothing.
//
// Staff either refund (declineOrder: restock + refund) or give the seller more
// time (an "extended" event, which restarts the clock, reminders included).
//
// Pure on purpose, so it's testable without a database; the database side is
// unsent-orders.server.ts.

export const NUDGE_DAYS = [2, 4] as const;
export const STAFF_LIST_DAYS = 5;
export const BUYER_REQUEST_DAYS = 7;

const DAY = 24 * 60 * 60 * 1000;

type EventLike = { kind: string; at: string };

/** When the seller's wait started: the payment, or later the courier giving
 *  the parcel back (courier_cancelled), or staff granting more time
 *  (extended) -- whichever is latest. */
export function waitingSince(facts: {
  paidAt: string | null;
  createdAt: string;
  events: EventLike[];
}): string {
  let since = facts.paidAt ?? facts.createdAt;
  for (const e of facts.events) {
    if ((e.kind === "courier_cancelled" || e.kind === "extended") && e.at > since) since = e.at;
  }
  return since;
}

/** Whole days waited (floored). */
export function daysWaiting(since: string, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(since).getTime()) / DAY));
}

/** The reminder due today, if any. The cron runs once a day, so each window
 *  [n, n+1) days matches exactly one run. */
export function nudgeDue(since: string, now: Date): number | null {
  const days = daysWaiting(since, now);
  return (NUDGE_DAYS as readonly number[]).includes(days) ? days : null;
}

/** The buyer's refund request still standing: asked after the wait started. */
export function refundRequestedAt(events: EventLike[], since: string): string | null {
  const asked = events.filter((e) => e.kind === "refund_requested" && e.at >= since);
  return asked.length ? asked[asked.length - 1].at : null;
}

/** Whether staff should see it: waited long enough, or the buyer asked. */
export function onStaffList(since: string, requested: boolean, now: Date): boolean {
  return requested || daysWaiting(since, now) >= STAFF_LIST_DAYS;
}

/** Whether the buyer may ask now. */
export function buyerCanRequest(since: string, requested: boolean, now: Date): boolean {
  return !requested && daysWaiting(since, now) >= BUYER_REQUEST_DAYS;
}

/** When the buyer may ask, for the order page ("from Friday"). */
export function buyerRequestFrom(since: string): string {
  return new Date(new Date(since).getTime() + BUYER_REQUEST_DAYS * DAY).toISOString();
}

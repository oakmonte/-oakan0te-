// The rules behind the staff "Disputes & payouts" desk (/staff/disputes).
// Pure on purpose: which reports are still open, what staff may do about one,
// and how a seller's payout transfer is retried, are all decided here from
// plain rows, so they're testable without Paystack or a database.
//
// The database side is disputes.server.ts.

/* ---------- open disputes ---------- */

/** order_events kinds that settle a buyer's problem report (order-events.server.ts):
 *  the held payout was paid, or the order closed with the money going back. */
export const SETTLEMENT_KINDS = [
  "released",
  // A self-delivered order reported while on its way (it's the only kind
  // that can be) is settled once it's delivered: the code, the buyer's
  // "I've received it", or staff releasing it.
  "delivered",
  "refund_started",
  "refund_manual",
  "cancelled",
  "declined",
] as const;

type EventLike = { kind: string; note: string | null; at: string };

/** The buyer's report that is still waiting on someone: the newest "disputed"
 *  event with no settlement event at or after it. Null when there is none. */
export function openDispute(events: EventLike[]): { note: string | null; at: string } | null {
  const time = (e: EventLike) => new Date(e.at).getTime();
  const disputes = events.filter((e) => e.kind === "disputed");
  if (disputes.length === 0) return null;
  const latest = disputes.reduce((a, b) => (time(b) > time(a) ? b : a));
  const settled = events.some(
    (e) => (SETTLEMENT_KINDS as readonly string[]).includes(e.kind) && time(e) >= time(latest),
  );
  return settled ? null : { note: latest.note, at: latest.at };
}

export type DisputeActions = {
  release: boolean;
  refund: boolean;
  /** Why neither is offered, in plain words; null when both are. */
  blocked: string | null;
};

/** What staff may do about one order. Both money moves need the order still
 *  "delivered" with the seller's payout held (no ledger row): that is the
 *  state every payer and the refund compare-and-set on, so anything else has
 *  already moved and must be looked at by hand. */
export function disputeActions(facts: {
  status: string;
  open: boolean;
  sellerPaid: boolean;
  /** A seller-delivered order can be reported while still "shipped". */
  selfDelivered?: boolean;
}): DisputeActions {
  const none = (blocked: string): DisputeActions => ({ release: false, refund: false, blocked });
  if (!facts.open) return none("Already settled.");
  if (facts.sellerPaid) {
    return none("The seller's payout has already started. See Payouts owed below.");
  }
  if (facts.status === "shipped" && facts.selfDelivered) {
    return { release: true, refund: true, blocked: null };
  }
  if (facts.status !== "delivered") {
    return none(`The order is ${facts.status.replace(/_/g, " ")}. Check it by hand.`);
  }
  return { release: true, refund: true, blocked: null };
}

/* ---------- payout transfer references ---------- */

// A seller's payout is one payout_ledger row, and the row id is the Paystack
// transfer reference (payouts.server.ts). Paystack spends a reference once,
// so a retry after a failed transfer needs a new one: attempt 1 is the plain
// "payout-<id>" every payout has always used, attempt n is "payout-<id>-r<n>".
// The ledger keeps one row per order either way.

export const PAYOUT_REF_PREFIX = "payout-";
export const MAX_TRANSFER_ATTEMPTS = 10;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function payoutReference(ledgerId: string, attempt = 1): string {
  return attempt <= 1
    ? `${PAYOUT_REF_PREFIX}${ledgerId}`
    : `${PAYOUT_REF_PREFIX}${ledgerId}-r${attempt}`;
}

/** The ledger row and attempt behind a transfer reference; null for anything
 *  that isn't a payout (the webhook sees every transfer on the account). */
export function parsePayoutReference(
  reference: string,
): { ledgerId: string; attempt: number } | null {
  if (!reference.startsWith(PAYOUT_REF_PREFIX)) return null;
  const rest = reference.slice(PAYOUT_REF_PREFIX.length);
  const ledgerId = rest.slice(0, 36);
  if (!UUID.test(ledgerId)) return null;
  const tail = rest.slice(36);
  if (tail === "") return { ledgerId, attempt: 1 };
  const m = /^-r(\d{1,3})$/.exec(tail);
  if (!m) return null;
  const attempt = Number(m[1]);
  return attempt >= 2 ? { ledgerId, attempt } : null;
}

/** What Paystack says about one reference (GET /transfer/verify). */
export type TransferLookup = { found: false } | { found: true; status: string };

/** Transfer statuses that are over without paying: that reference is spent
 *  and nothing went out, so the next one may be tried. */
const SPENT = new Set(["failed", "reversed", "abandoned"]);

export function transferSpent(status: string): boolean {
  return SPENT.has(status.toLowerCase());
}

export type RetryPlan =
  /** No attempt is live or paid: send a new transfer under this reference. */
  | { kind: "send"; attempt: number; reference: string }
  /** Paystack paid one of the attempts; the ledger just never heard. */
  | { kind: "paid"; reference: string }
  /** An attempt is still in flight (pending, OTP, queued...): sending another
   *  could pay twice, so wait for it. */
  | { kind: "wait"; reference: string; status: string }
  | { kind: "exhausted" };

/** Decides a retry from Paystack's answers for attempts 1, 2, 3... in order.
 *  The caller stops asking at the first reference that isn't found or isn't
 *  spent; this reads that list. A new transfer is only ever sent under the
 *  first reference Paystack has never seen, after every earlier one is known
 *  to have failed -- and if Paystack had in fact seen it, it refuses the
 *  duplicate, so a wrong "not found" can't pay twice either. */
export function planTransferRetry(ledgerId: string, lookups: TransferLookup[]): RetryPlan {
  for (let i = 0; i < lookups.length; i++) {
    const attempt = i + 1;
    const reference = payoutReference(ledgerId, attempt);
    const found = lookups[i];
    if (!found.found) {
      return attempt > MAX_TRANSFER_ATTEMPTS
        ? { kind: "exhausted" }
        : { kind: "send", attempt, reference };
    }
    const status = found.status.toLowerCase();
    if (status === "success") return { kind: "paid", reference };
    if (!transferSpent(status)) return { kind: "wait", reference, status };
  }
  const next = lookups.length + 1;
  if (next > MAX_TRANSFER_ATTEMPTS) return { kind: "exhausted" };
  return { kind: "send", attempt: next, reference: payoutReference(ledgerId, next) };
}

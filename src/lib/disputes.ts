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
  // Paid out, or settled as fine: the code, the buyer's "I've received it", or
  // staff. Not "delivered": a courier saying so doesn't answer a buyer who
  // reported a problem, and counting it hid their report from staff.
  "released",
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

/** Starts the note of a "disputed" event that came from the buyer's bank
 *  (paystack-events.server.ts), not from the buyer's order page. */
export const BANK_DISPUTE = "Bank dispute";

/** The bank is still looking into this payment. The buyer's code or their
 *  "I've received it" doesn't pay the seller then: the bank may take the money
 *  back, so staff settle it. */
export function openBankDispute(events: EventLike[]): boolean {
  return openDispute(events.filter((e) => e.kind !== "disputed" || isBankNote(e.note))) !== null;
}

function isBankNote(note: string | null): boolean {
  return !!note?.startsWith(BANK_DISPUTE);
}

export type DisputeActions = {
  release: boolean;
  refund: boolean;
  /** Nothing left to move, only a report to put away. */
  close: boolean;
  /** Why no money can move, in plain words; null when it can. */
  blocked: string | null;
};

/** What staff may do about one order. Money only moves while the seller has no
 *  payout_ledger row; the order's status is what every payer and the refund
 *  compare-and-set on. */
export function disputeActions(facts: {
  status: string;
  open: boolean;
  sellerPaid: boolean;
  /** Sent, and nobody has confirmed it for a week (needsHandCheck). */
  unconfirmed?: boolean;
}): DisputeActions {
  const none = (blocked: string, close = false): DisputeActions => ({
    release: false,
    refund: false,
    close,
    blocked,
  });
  if (!facts.open && !facts.unconfirmed) return none("Already settled.");
  if (facts.sellerPaid) {
    return none("The seller's payout has already started. See Payouts owed below.", facts.open);
  }
  switch (facts.status) {
    case "shipped":
    case "delivered":
      return { release: true, refund: true, close: false, blocked: null };
    case "paid":
      // Reported, and now back with the seller (the courier cancelled), or
      // the bank opened a dispute before it was sent: nothing to pay for.
      return { release: false, refund: true, close: false, blocked: null };
    default:
      return none(`The order is ${facts.status.replace(/_/g, " ")}.`, facts.open);
  }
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

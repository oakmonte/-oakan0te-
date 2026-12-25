// A changed payout bank account waits before anything is sent to it. Anyone who
// gets into a seller's account could otherwise point the next payout at their
// own bank with nobody knowing. The seller is told at once (notices.server.ts)
// and has this long to say it wasn't them.
//
// Read from the row's own times, so no migration was needed: created_at is the
// first account the store ever saved, updated_at moves only when the bank or
// number changes (api.store.payout.ts). Pure, so it's tested without a database.

export const BANK_CHANGE_HOLD_HOURS = 48;

/** Starts the note on a payout_ledger row that is waiting for this. The daily
 *  cron sends those by themselves (sendHeldPayouts). */
export const BANK_HOLD_NOTE = "Waiting: the seller changed their bank account";

/** When payouts to this account may start, or null when they already may. */
export function bankHoldUntil(
  account: { created_at: string; updated_at: string },
  now: Date = new Date(),
): string | null {
  const changed = Date.parse(account.updated_at);
  // The first account was never a change. Both times come from one insert.
  if (!(changed - Date.parse(account.created_at) > 1000)) return null;
  const until = changed + BANK_CHANGE_HOLD_HOURS * 60 * 60 * 1000;
  return until > now.getTime() ? new Date(until).toISOString() : null;
}

/** "••4821", all that a message or a log may say about an account number. */
export function maskedAccount(accountNumber: string): string {
  return `••${accountNumber.slice(-4)}`;
}

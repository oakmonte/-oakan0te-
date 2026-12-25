// Delivery codes: how Oakmonte knows the buyer actually has their order before
// the seller is paid.
//
//   - Every order gets a 6-digit delivery code that only the buyer sees, on
//     their order page, and a 6-digit pickup PIN that only the seller sees.
//     The seller gives the PIN to whoever delivers it, with the parcel.
//   - Riders use one page, oakmonte.store/rider: Collect with the pickup PIN
//     at the seller's, Deliver with the buyer's code at the door (marks it
//     delivered and pays the seller). The page shows nothing about the order.
//   - Six digits are short enough to read out (Diadem, 2026-12-10), and the
//     rider's phone does the rest, like a courier's rider app: the pickup PIN
//     finds the order (unique among live orders, wrong PINs capped per
//     phone, and more loosely per network) and ties it to that phone; Deliver checks the buyer's code only
//     against orders that phone collected. A phone that collected nothing
//     can't confirm anything, so guessing buyers' codes gets nowhere.
//   - A seller delivering in person types the buyer's code on their own order
//     page instead, against that one order (SELLER_CODE_TRIES).
//   - When the courier says delivered and nobody entered a code, the payout
//     waits REPORT_WINDOW_HOURS for the buyer to report a problem.
//
// The code never reaches the seller (it would let them "deliver" what they
// never handed over) and the pickup PIN never reaches the buyer. Pure helpers
// here; the database side is delivery-code.server.ts.

/** Digits in both the buyer's delivery code and the seller's pickup PIN. */
export const CODE_LENGTH = 6;

/** Wrong pickup PINs one phone may type on the rider page in an hour. */
export const RIDER_WRONG_PER_HOUR = 10;

/** Wrong pickup PINs a whole network may type in an hour, counted only for
 *  phones that have never collected an order. High because a mobile network
 *  puts many phones behind one address: at 10, one person's mistakes locked
 *  every rider near them out. It still stops someone who clears the phone's
 *  cookie from guessing without end. */
export const NETWORK_WRONG_PER_HOUR = 200;

/** Wrong buyer's codes a rider's phone may type in an hour, per order it has
 *  collected and not delivered yet. */
export const DELIVER_WRONG_PER_ORDER = 5;

/** Wrong buyer's codes a seller may type on their order page, in all. */
export const SELLER_CODE_TRIES = 5;

/** How long the buyer has to report a problem after a courier delivery that no
 *  code confirmed, before the seller is paid anyway. */
export const REPORT_WINDOW_HOURS = 48;

const HOUR_MS = 60 * 60 * 1000;

/** A fresh 6-digit code, leading zeros kept ("042917"): one CSPRNG
 *  draw per digit, rejection-sampled so every digit is equally likely. */
export function newCode(): string {
  const buf = new Uint8Array(1);
  let out = "";
  while (out.length < CODE_LENGTH) {
    crypto.getRandomValues(buf);
    if (buf[0] < 250) out += String(buf[0] % 10);
  }
  return out;
}

/** A fresh rider key: 16 random bytes, base64url (22 characters). Kept on each
 *  code row (the column is required); the rider page no longer uses it. */
export function newRiderKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function isCode(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{6}$/.test(value);
}

/** What a rider typed, as a code: digits only, so "042 917" and "042-917"
 *  both count. */
export function readCodeInput(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "").slice(0, 12) : "";
}

/** Compares two codes in time that doesn't depend on where they differ. */
export function sameCode(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** "042917" -> "042 917", easier to read out at the door. */
export function formatCode(code: string): string {
  return code.length === CODE_LENGTH ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** When the buyer's window to report a problem closes, for an order the
 *  courier delivered at `deliveredAt`. */
export function reportDeadline(deliveredAt: string): string {
  return new Date(new Date(deliveredAt).getTime() + REPORT_WINDOW_HOURS * HOUR_MS).toISOString();
}

/** Whether a courier-delivered order's held payout is due: the window has
 *  passed and the buyer reported nothing. */
export function heldPayoutDue(
  order: { deliveredAt: string; disputed: boolean },
  now: Date = new Date(),
): boolean {
  if (order.disputed) return false;
  return now.getTime() >= new Date(reportDeadline(order.deliveredAt)).getTime();
}

/** Whether a delivered order with no payout yet should be paid now. `decided`:
 *  someone settled it (the code, the buyer, staff), so a payout that's missing
 *  was lost on the way and is tried again. Otherwise it's the courier's word
 *  alone, and waits out the report window. */
export function deliveredPayoutDue(
  order: { decided: boolean; openReport: boolean; deliveredAt: string },
  now: Date = new Date(),
): boolean {
  if (order.openReport) return false;
  return order.decided || heldPayoutDue({ deliveredAt: order.deliveredAt, disputed: false }, now);
}

/** The rider page, on whichever host the caller is on. */
export function riderPage(origin: string): string {
  return `${origin.replace(/\/$/, "")}/rider`;
}

/** Shipbubble's delivery_instructions for the courier: where to enter the
 *  seller's pickup PIN and the buyer's code. Best effort -- whether a rider
 *  reads it is up to the courier company. Short, since riders read it on a
 *  phone. */
export function courierInstructions(page: string): string {
  const bare = page.replace(/^https?:\/\//, "");
  return `Oakmonte order: at ${bare}, tap Collect and enter the seller's pickup PIN when you collect, then tap Deliver and enter the buyer's code at the door.`;
}

// Delivery codes: how Oakmonte knows the buyer actually has their order before
// the seller is paid.
//
//   - Every order gets a 10-digit delivery code that only the buyer sees, on
//     their order page.
//   - A courier order also gets a 10-digit pickup PIN that only the seller
//     sees. They give it to the rider with the parcel (or write it on it).
//   - Riders use one page, oakmonte.store/rider (Diadem, 2026-12-09): pick
//     Collect and type the pickup PIN at the seller's (records the pickup),
//     pick Deliver and type the buyer's code at the door (marks it delivered
//     and pays the seller). The code alone finds the order, so the page needs
//     no link and shows nothing about the order.
//   - That only works if codes can't be guessed: 10 digits (ten billion of
//     each), unique across every order (the database refuses a repeat), and
//     wrong codes capped per network (RIDER_WRONG_PER_HOUR). With thousands
//     of live orders a random guess lands about once in a million tries, and
//     the cap allows a handful an hour.
//   - When the courier says delivered and nobody entered a code, the payout
//     waits REPORT_WINDOW_HOURS for the buyer to report a problem.
//
// The code never reaches the seller (it would let them "deliver" what they
// never handed over) and the pickup PIN never reaches the buyer. Pure helpers
// here; the database side is delivery-code.server.ts.

/** Digits in both the buyer's delivery code and the seller's pickup PIN. */
export const CODE_LENGTH = 10;

/** Wrong codes one network may type on the rider page in an hour. */
export const RIDER_WRONG_PER_HOUR = 10;

/** How long the buyer has to report a problem after a courier delivery that no
 *  code confirmed, before the seller is paid anyway. */
export const REPORT_WINDOW_HOURS = 48;

const HOUR_MS = 60 * 60 * 1000;

/** A fresh 10-digit code, leading zeros kept ("0429175538"): one CSPRNG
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
  return typeof value === "string" && /^[0-9]{10}$/.test(value);
}

/** What a rider typed, as a code: digits only, so "042 917 5538" and
 *  "042-917-5538" both count. */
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

/** "0429175538" -> "042 917 5538", easier to read out at the door. */
export function formatCode(code: string): string {
  return code.length === CODE_LENGTH
    ? `${code.slice(0, 3)} ${code.slice(3, 6)} ${code.slice(6)}`
    : code;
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

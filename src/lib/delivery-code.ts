// Delivery codes: how Oakmonte knows the buyer actually has their order before
// the seller is paid.
//
//   - Every order gets a 6-digit code that only the buyer sees, on their order
//     page, and a rider link (/d/<riderKey>) for whoever hands it over: the
//     courier's rider (the link rides in Shipbubble's delivery instructions) or
//     the seller delivering it themselves (it's on their order screen).
//   - At the door the buyer reads out the code; the rider types it into the
//     link. The right code marks the order delivered and pays the seller.
//   - When the courier says delivered and nobody entered a code, the payout
//     waits REPORT_WINDOW_HOURS for the buyer to report a problem.
//
// The code never reaches the seller (it would let them "deliver" what they
// never handed over), and the rider key is random, not derived from the code
// or the order. Pure helpers here; the database side is delivery-code.server.ts.

export const DELIVERY_CODE_LENGTH = 6;

/** Tries a rider link takes, right or wrong, before it stops taking codes. A
 *  guesser gets five chances at a million. */
export const MAX_CODE_ATTEMPTS = 5;

/** How long the buyer has to report a problem after a courier delivery that no
 *  code confirmed, before the seller is paid anyway. */
export const REPORT_WINDOW_HOURS = 48;

const HOUR_MS = 60 * 60 * 1000;

/** Uniform random integer in [0, max), from the platform's CSPRNG (browser,
 *  Node and Bun alike). Rejection sampling keeps it free of modulo bias. */
function randomBelow(max: number): number {
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % max;
  }
}

/** A fresh 6-digit code, leading zeros kept ("042917"). */
export function newDeliveryCode(): string {
  return String(randomBelow(10 ** DELIVERY_CODE_LENGTH)).padStart(DELIVERY_CODE_LENGTH, "0");
}

/** A fresh rider key: 16 random bytes, base64url (22 characters). */
export function newRiderKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function isDeliveryCode(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{6}$/.test(value);
}

export function isRiderKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{22}$/.test(value);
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
export function formatDeliveryCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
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

/** The rider link, on whichever host the caller is on. */
export function riderLink(origin: string, riderKey: string): string {
  return `${origin.replace(/\/$/, "")}/d/${riderKey}`;
}

/** Shipbubble's delivery_instructions for the courier: asks the rider to
 *  collect the buyer's code. Best effort -- whether a rider reads it is up to
 *  the courier company. Short, since riders read it on a phone. */
export function courierInstructions(link: string): string {
  const bare = link.replace(/^https?:\/\//, "");
  return `On delivery, ask the buyer for their 6-digit Oakmonte delivery code and enter it at ${bare} to confirm.`;
}

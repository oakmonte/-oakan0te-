// Delivery codes: how Oakmonte knows the buyer actually has their order before
// the seller is paid.
//
//   - Every order gets a 6-digit code that only the buyer sees, on their order
//     page, and a rider link (/d/<riderKey>) for whoever hands it over: the
//     courier's rider (the link rides in Shipbubble's delivery instructions) or
//     the seller delivering it themselves (it's on their order screen).
//   - At the door the buyer reads out the code; the rider types it into the
//     link. The right code marks the order delivered and pays the seller.
//   - A courier order also has a 4-digit pickup PIN that only the seller sees.
//     They give it to the rider with the parcel (or write it on it), and the
//     rider enters it on the same link when collecting: that records the
//     pickup and opens the delivery step. It's how the rider knows which
//     parcel is which order, and how Oakmonte knows the courier has it.
//   - When the courier says delivered and nobody entered a code, the payout
//     waits REPORT_WINDOW_HOURS for the buyer to report a problem.
//
// The code never reaches the seller (it would let them "deliver" what they
// never handed over), the pickup PIN never reaches the buyer, and the rider
// key is random, not derived from either or from the order. Pure helpers
// here; the database side is delivery-code.server.ts.

export const DELIVERY_CODE_LENGTH = 6;

/** Tries a rider link takes, right or wrong, before it stops taking codes. A
 *  guesser gets five chances at a million. */
export const MAX_CODE_ATTEMPTS = 5;

export const PICKUP_CODE_LENGTH = 4;

/** Tries at the pickup PIN. More than the buyer's code: guessing it gains
 *  nothing but a "collected" line (the seller knows it anyway), and a typo at
 *  the seller's door shouldn't lock the rider out of the delivery step. */
export const MAX_PICKUP_ATTEMPTS = 10;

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

/** A fresh 4-digit pickup PIN ("0381"). */
export function newPickupCode(): string {
  return String(randomBelow(10 ** PICKUP_CODE_LENGTH)).padStart(PICKUP_CODE_LENGTH, "0");
}

export function isPickupCode(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{4}$/.test(value);
}

export function isDeliveryCode(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{6}$/.test(value);
}

/** An order number as the rider typed it ("#6A4F81D5", "6a4f 81d5"), as the
 *  8 hex characters order-status.ts shows, or null if it can't be one. */
export function readOrderNumber(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/[#\s-]/g, "").toUpperCase();
  return /^[0-9A-F]{8}$/.test(v) ? v : null;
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
  return `${origin.replace(/\/$/, "")}/rider/${riderKey}`;
}

/** Shipbubble's delivery_instructions for the courier: the pickup PIN from
 *  the seller, the buyer's code at the door, both on the link. Best effort --
 *  whether a rider reads it is up to the courier company. Short, since riders
 *  read it on a phone. */
export function courierInstructions(link: string): string {
  const bare = link.replace(/^https?:\/\//, "");
  return `Oakmonte order: enter the seller's 4-digit pickup PIN at ${bare} when you collect, and the buyer's 6-digit code there on delivery.`;
}

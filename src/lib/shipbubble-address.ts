// The versions of an address to try with Shipbubble's /shipping/address/validate,
// most specific first. Its geocoder rejects addresses it would find with a
// little less in them ("Sorry, we couldn't validate the provided address"):
// a postal code or landmark tail, a place name ahead of the street
// ("Covenant University, KM 10 Idiroko Rd"), "Ogun State" rather than "Ogun",
// or a GPS pin that disagrees with the text. Each step drops one of those.
//
// The pin is the big one. Logged 2026-12-01 (a seller on Covenant
// University's campus): every version sent WITH the phone's pin failed, and
// the same text without it passed. So each version is tried with the pin and
// then straight away without it -- the fullest text that works wins, rather
// than the plainest.
//
// Shared by the seller's pickup-location check and the buyer's checkout check,
// so both get the same chances.

export type AddressAttempt = { text: string; usePin: boolean };

/** "street, city, state, country" with any leading place name dropped and
 *  "State" taken off the state. */
export function plainAddress(loose: string): string {
  let parts = loose
    .split(",")
    .map((p) => p.trim().replace(/\s+state$/i, ""))
    .filter(Boolean);
  // Street, city, state, country is four. More means line 1 carried a place
  // name (or a second line) ahead of the street: keep the street onwards.
  if (parts.length > 4) parts = parts.slice(parts.length - 4);
  return parts.join(", ");
}

export function addressAttempts(full: string, loose: string, hasPin: boolean): AddressAttempt[] {
  const out: AddressAttempt[] = [];
  const add = (text: string, usePin: boolean) => {
    if (text.length < 8) return;
    if (out.some((a) => a.text === text && a.usePin === usePin)) return;
    out.push({ text, usePin });
  };
  const texts = [full, loose, plainAddress(loose || full)].filter(Boolean);
  for (const text of texts) {
    if (hasPin) add(text, true);
    add(text, false);
  }
  return out;
}

/** A "couldn't find it" answer worth trying the next version for. 401/403 are
 *  our key, 429 our quota, 5xx their outage -- none is the address. */
export function isAddressMiss(status: number): boolean {
  return status >= 400 && status < 500 && ![401, 403, 429].includes(status);
}

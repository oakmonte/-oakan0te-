import { isValidPhone, phoneE164 } from "@/lib/phone";

// The one-page checkout's rules, apart from its screen: what still has to be
// filled in, when an address is worth checking again, and what survives a trip
// to the payment page and back.

export type CheckoutForm = {
  name: string;
  email: string;
  phone: string;
  /** The phone's own country, apart from the address's. */
  phoneCountry: string;
  addressLine: string;
  addressLine2: string;
  country: string;
  countryCode: string;
  stateName: string;
  city: string;
  postalCode: string;
  coords: { lat: number; lng: number } | null;
};

/** In the order they sit on the page, so the first one missing is the one to
 *  scroll to. */
export const CHECKOUT_FIELDS = [
  "name",
  "email",
  "phone",
  "address",
  "country",
  "state",
  "city",
] as const;
export type CheckoutField = (typeof CHECKOUT_FIELDS)[number];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// "12" or "Lekki" alone isn't an address a rider can use: it needs at least two
// spaced words, one with letters. A house number is common but not universal,
// so a missing one only nudges (see the hint under the field).
export function addressLineOk(v: string) {
  const words = v.trim().split(/\s+/).filter(Boolean);
  return words.length >= 2 && /[a-zA-Z]/.test(v);
}

/** What still needs fixing before the address can be checked and priced. */
export function missingFields(form: CheckoutForm, emailOnFile: boolean): CheckoutField[] {
  const email = form.email.trim();
  const wrong: Record<CheckoutField, boolean> = {
    name: form.name.trim().split(/\s+/).filter(Boolean).length < 2,
    // Optional: only a typed one can be wrong.
    email: !emailOnFile && email !== "" && !EMAIL.test(email),
    phone: !isValidPhone(form.phone, form.phoneCountry),
    address: !addressLineOk(form.addressLine),
    country: !form.country.trim(),
    state: !form.stateName.trim(),
    city: !form.city.trim(),
  };
  return CHECKOUT_FIELDS.filter((f) => wrong[f]);
}

/** The body /api/shipping/address is asked with. The courier's record of the
 *  address holds the name, phone and email too, so a change to any of these
 *  is a new address to check. Compared as text (addressKey). */
export function addressRequest(form: CheckoutForm) {
  const join = (parts: string[]) =>
    parts
      .map((p) => p.trim())
      .filter(Boolean)
      .join(", ");
  return {
    name: form.name.trim(),
    // Full international form, so the server can check it whatever country the
    // address is in.
    phone: phoneE164(form.phone, form.phoneCountry) ?? form.phone.trim(),
    countryCode: form.countryCode,
    email: form.email.trim(),
    address: join([
      form.addressLine,
      form.addressLine2,
      form.city,
      form.stateName,
      form.postalCode,
      form.country,
    ]),
    state: form.stateName,
    country: form.country,
    looseAddress: join([form.addressLine, form.city, form.stateName, form.country]),
    lat: form.coords?.lat,
    lng: form.coords?.lng,
  };
}

export const addressKey = (form: CheckoutForm) => JSON.stringify(addressRequest(form));

// What was typed, kept for this tab only: going to Paystack and back reloads
// the page (always, inside Instagram's and TikTok's own browsers), and nobody
// types an address twice. sessionStorage, not localStorage: it goes when the
// tab does, so a shared phone doesn't keep a stranger's address.
const DRAFT_KEY = "oakmonte-checkout-details";

const TEXT_FIELDS = [
  "name",
  "email",
  "phone",
  "phoneCountry",
  "addressLine",
  "addressLine2",
  "country",
  "countryCode",
  "stateName",
  "city",
  "postalCode",
] as const;

/** Reads a saved draft, keeping only what is really there and of the right
 *  kind: it is storage, so anything could be in it. */
export function parseDraft(raw: string | null): Partial<CheckoutForm> | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const saved = data as Record<string, unknown>;
  const out: Partial<CheckoutForm> = {};
  for (const f of TEXT_FIELDS) {
    const v = saved[f];
    if (typeof v === "string" && v) out[f] = v.slice(0, 300);
  }
  const c = saved.coords as { lat?: unknown; lng?: unknown } | null | undefined;
  if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
    out.coords = { lat: c.lat as number, lng: c.lng as number };
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function loadDraft(): Partial<CheckoutForm> | null {
  try {
    return parseDraft(window.sessionStorage.getItem(DRAFT_KEY));
  } catch {
    return null; // storage switched off (some in-app browsers)
  }
}

export function saveDraft(form: CheckoutForm) {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(form));
  } catch {
    // Nothing to do: the form still works, it just won't be remembered.
  }
}

/** Whether to stop and show the buyer a new total instead of charging it. The
 *  delivery price is asked for again as the order is made and couriers move
 *  theirs, so the order can cost more than the button said. Cheaper is fine;
 *  a naira covers rounding. `shown` missing: an older page, which never said. */
export function totalWentUp(shown: unknown, totalKobo: number): boolean {
  return typeof shown === "number" && Number.isFinite(shown) && totalKobo > shown + 100;
}

import { isValidPhoneNumber, type CountryCode } from "libphonenumber-js/mobile";

/** Characters a phone field accepts while typing: digits, a leading +,
 *  spaces, dashes and brackets. */
export function phoneInput(raw: string): string {
  return raw.replace(/[^0-9+\s()-]/g, "").slice(0, 20);
}

/** A Nigerian mobile number once spaces, dashes and brackets are gone:
 *  0 + 70/80/81/90/91 + 8 digits, or the same after +234 / 234 (with or
 *  without the 0). Mobile only -- the courier calls or texts it. */
const NG_MOBILE = /^(?:\+?234|0|\+?2340)[789][01]\d{8}$/;

/** A real mobile number for the given country (ISO code, "NG" by default):
 *  the courier calls or texts it. Nigeria: NG_MOBILE. Every other country:
 *  libphonenumber's mobile metadata, which knows each country's real mobile
 *  prefixes and lengths (a UK 07..., a Ghana 024..., a US 10-digit...). A
 *  number with its own +code is judged by that code, whatever country is
 *  picked. Too long, too short or a made-up prefix fails. */
export function isValidPhone(phone: string, country: string | null | undefined = "NG"): boolean {
  const trimmed = phone.trim();
  if (!trimmed) return false;
  const intl = trimmed.startsWith("+") && !/^\+\s*234/.test(trimmed);
  if (!intl && (!country || country.toUpperCase() === "NG")) {
    return NG_MOBILE.test(trimmed.replace(/[\s()-]/g, ""));
  }
  try {
    return isValidPhoneNumber(trimmed, (country || "NG").toUpperCase() as CountryCode);
  } catch {
    return false;
  }
}

import {
  getCountries,
  getCountryCallingCode,
  isValidPhoneNumber,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/mobile";

/** Characters a phone field accepts while typing: digits, a leading +,
 *  spaces, dashes and brackets. */
export function phoneInput(raw: string): string {
  return raw.replace(/[^0-9+\s()-]/g, "").slice(0, 20);
}

/** A Nigerian mobile number once spaces, dashes and brackets are gone:
 *  70/80/81/90/91 + 8 digits, after a 0, after +234 / 234 (with or without
 *  the 0), or bare -- the +234 box already sits beside the field, so
 *  8169919706 means the same as 08169919706. Mobile only -- the courier
 *  calls or texts it. */
const NG_MOBILE = /^(?:\+?2340?|0)?[789][01]\d{8}$/;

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

/** The number in full international form (+2348031234567), judged against
 *  `country` unless it carries its own +code. Null when it isn't a valid
 *  mobile number. What checkout sends, so the server can check it whatever
 *  country the delivery address is in. */
export function phoneE164(phone: string, country: string = "NG"): string | null {
  if (!isValidPhone(phone, country)) return null;
  const parsed = parsePhoneNumberFromString(phone.trim(), country.toUpperCase() as CountryCode);
  return parsed?.number ?? null;
}

/** The country a number typed with its own +code belongs to. The picked
 *  country wins whenever it shares that code: +44 is the UK as well as
 *  Guernsey and Jersey, +1 the US as well as Canada. Null when the number
 *  has no +code or the code says nothing more specific. */
export function phoneCountryOf(phone: string, picked: string): string | null {
  const trimmed = phone.trim();
  if (!trimmed.startsWith("+")) return null;
  const parsed = parsePhoneNumberFromString(trimmed);
  if (!parsed) return null;
  try {
    if (getCountryCallingCode(picked.toUpperCase() as CountryCode) === parsed.countryCallingCode) {
      return picked.toUpperCase();
    }
  } catch {
    // Not a country libphonenumber knows: go by the number.
  }
  return parsed.country ?? null;
}

export type DialCountry = { code: string; name: string; dial: string; flag: string };

/** A country's flag emoji, from its two-letter code. */
function flagOf(code: string): string {
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

let dialList: DialCountry[] | null = null;

/** Every country with a dialling code, by English name. */
export function dialCountries(): DialCountry[] {
  if (dialList) return dialList;
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    // Very old browser: codes stand in for names.
  }
  dialList = getCountries()
    .map((code) => ({
      code,
      name: names?.of(code) ?? code,
      dial: getCountryCallingCode(code),
      flag: flagOf(code),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return dialList;
}

export function dialCountry(code: string): DialCountry {
  const upper = code.toUpperCase();
  return (
    dialCountries().find((c) => c.code === upper) ?? {
      code: "NG",
      name: "Nigeria",
      dial: "234",
      flag: flagOf("NG"),
    }
  );
}

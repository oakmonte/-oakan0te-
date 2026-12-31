// Coercions shared by every profile.
//
// The rule throughout: an unparseable value becomes null, never 0 and never a
// guess. `is_complete` exists precisely so a product can land with missing
// fields; inventing a price of 0 would make an incomplete product look listable.

export function toText(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Parses a price or quantity out of whatever a spreadsheet produced.
 *
 * The comma is the trap. "₦12,500.00" is twelve and a half thousand, but a
 * European export writes thirty-two naira as "32,00" — and reading that as
 * 3200 multiplies a seller's price by a hundred silently, with nothing
 * downstream able to tell it apart from a genuinely expensive item.
 *
 * They are distinguishable by shape: a thousands separator always groups three
 * digits, so a comma followed by exactly two digits at the end of the string,
 * with no period anywhere, is a decimal comma. Everything else is treated as a
 * grouping separator, which is the correct default for the Nigerian and US
 * formats Oakmonte actually sees.
 */
export function toNumber(value) {
  const text = toText(value);
  if (text === null) return null;

  const decimalComma = /^[^\d\-]*-?\d{1,3},\d{2}[^\d]*$/.test(text) && !text.includes(".");
  const normalized = decimalComma ? text.replace(",", ".") : text;

  // Strips currency symbols, grouping separators and stray spaces.
  const cleaned = normalized.replace(/[^0-9.\-]/g, "");
  if (cleaned === "" || cleaned === "-" || cleaned === ".") return null;

  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function toInteger(value) {
  const n = toNumber(value);
  return n === null ? null : Math.round(n);
}

export function kgToGrams(value) {
  const kg = toNumber(value);
  return kg === null ? null : Math.round(kg * 1000);
}

export function toList(value, separator = ",") {
  const text = toText(value);
  if (text === null) return [];
  return text
    .split(separator)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * External ids stay strings, always. A Shopify or Bumpa product id past
 * 2^53-1 that goes through Number() comes back rounded, the row imports
 * looking correct, and the next sync fails to match it — producing a duplicate
 * catalogue rather than an update.
 */
export function toExternalId(value) {
  const text = toText(value);
  return text === null ? null : text;
}

/**
 * Oakmonte's own slug. Never an identity key — two different source products
 * can slugify identically, which is why reconciliation uses
 * (store_id, source_platform, external_handle) instead.
 */
export function toSlug(value) {
  const text = toText(value);
  if (text === null) return null;
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

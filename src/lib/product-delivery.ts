// How a product reaches the buyer (Diadem, 2026-12-08). Set per product, in
// its Inventory sheet, under "Continue selling when out of stock":
//
//   automatic  (default) Oakmonte prices couriers at checkout and the seller
//              books the one the buyer picked -- as before.
//   self       the seller delivers it themselves, at fees they set on the
//              product: within their state, state to state, country to
//              country. A blank fee means they don't deliver that far.
//
// Which fee applies comes from the store's pickup address (its first
// store_locations row) against the buyer's delivery address. A bag holding
// several self-delivered products is one trip, so it costs the highest of
// their fees, not the sum. A bag mixing both kinds pays the courier for the
// automatic pieces plus the seller's fee for the rest (shipping.server.ts).
//
// Columns: products.delivery_mode and products.self_delivery_*_kobo
// (20261208120000_product_self_delivery.sql).

export type DeliveryMode = "automatic" | "self";
export type DeliveryZone = "within_state" | "state_to_state" | "country_to_country";

/** Kobo per zone; null = doesn't deliver there. */
export type SelfDeliveryFees = Record<DeliveryZone, number | null>;

export const DELIVERY_ZONES: { key: DeliveryZone; label: string; hint: string }[] = [
  { key: "within_state", label: "Within state", hint: "Same state as your pickup address" },
  { key: "state_to_state", label: "State to state", hint: "Another state, same country" },
  { key: "country_to_country", label: "Country to country", hint: "Another country" },
];

/** The products columns behind this, for selects. */
export const DELIVERY_COLUMNS =
  "delivery_mode, self_delivery_within_state_kobo, self_delivery_state_to_state_kobo, self_delivery_country_to_country_kobo";

export type DeliveryRow = {
  delivery_mode: string;
  self_delivery_within_state_kobo: number | null;
  self_delivery_state_to_state_kobo: number | null;
  self_delivery_country_to_country_kobo: number | null;
};

export function deliveryModeOf(row: Pick<DeliveryRow, "delivery_mode"> | null | undefined) {
  return row?.delivery_mode === "self" ? "self" : "automatic";
}

export function feesOf(row: DeliveryRow): SelfDeliveryFees {
  return {
    within_state: row.self_delivery_within_state_kobo,
    state_to_state: row.self_delivery_state_to_state_kobo,
    country_to_country: row.self_delivery_country_to_country_kobo,
  };
}

// --- The product form's side ------------------------------------------------

/** What the form edits: fees as the naira the seller typed. */
export type DeliveryForm = { mode: DeliveryMode } & Record<DeliveryZone, string>;

export const DEFAULT_DELIVERY: DeliveryForm = {
  mode: "automatic",
  within_state: "",
  state_to_state: "",
  country_to_country: "",
};

export function deliveryFormFrom(row: DeliveryRow | null | undefined): DeliveryForm {
  if (!row) return DEFAULT_DELIVERY;
  const naira = (kobo: number | null) => (kobo == null ? "" : String(kobo / 100));
  return {
    mode: deliveryModeOf(row),
    within_state: naira(row.self_delivery_within_state_kobo),
    state_to_state: naira(row.self_delivery_state_to_state_kobo),
    country_to_country: naira(row.self_delivery_country_to_country_kobo),
  };
}

/** Naira text -> kobo. Blank is null (not delivered there); anything that
 *  isn't a non-negative amount is NaN, for the form to flag. */
export function feeKoboFromText(text: string): number | null {
  const clean = text.replace(/[,\s₦]/g, "");
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
}

/** The most a seller can charge for delivering one order, in naira. */
export const MAX_FEE_NAIRA = 10_000_000;

/** Why the form can't be saved as it is, or null. */
export function deliveryFormProblem(form: DeliveryForm): string | null {
  if (form.mode !== "self") return null;
  const kobo = DELIVERY_ZONES.map((z) => feeKoboFromText(form[z.key]));
  if (kobo.some((k) => Number.isNaN(k))) return "Enter each delivery fee as an amount in naira.";
  if (kobo.every((k) => k === null)) return "Set at least one delivery fee.";
  if (kobo.some((k) => k !== null && k > MAX_FEE_NAIRA * 100)) {
    return `A delivery fee can't be more than ₦${MAX_FEE_NAIRA.toLocaleString()}.`;
  }
  return null;
}

/** The columns to write for a form. Automatic keeps no fees, so switching
 *  back and forth never revives an old price by surprise. */
export function deliveryColumns(form: DeliveryForm): DeliveryRow {
  const self = form.mode === "self";
  const kobo = (z: DeliveryZone) => {
    const k = self ? feeKoboFromText(form[z]) : null;
    return k === null || Number.isNaN(k) ? null : k;
  };
  return {
    delivery_mode: self ? "self" : "automatic",
    self_delivery_within_state_kobo: kobo("within_state"),
    self_delivery_state_to_state_kobo: kobo("state_to_state"),
    self_delivery_country_to_country_kobo: kobo("country_to_country"),
  };
}

// --- Pickup places couriers can't find ----------------------------------------
//
// A seller can save a pickup address Shipbubble doesn't recognise
// (store_locations.courier_off). No courier is offered from there: the seller
// delivers, at the prices kept on that location.

export type PickupRow = Omit<DeliveryRow, "delivery_mode"> & {
  address_line: string | null;
  courier_off: boolean;
};

/** Out of a store's locations, oldest first: `courier`, where couriers collect
 *  (null = automatic delivery is off for this store), and `home`, where the
 *  seller's own deliveries are priced from. */
export function pickupPlaces<T extends PickupRow>(
  locations: T[],
): { courier: T | null; home: T | null } {
  const real = locations.filter((l) => l.address_line);
  const courier = real.find((l) => !l.courier_off) ?? null;
  const priced = real.find((l) =>
    DELIVERY_ZONES.some((z) => feesOf({ ...l, delivery_mode: "self" })[z.key] != null),
  );
  return { courier, home: (courier ? real[0] : (priced ?? real[0])) ?? null };
}

/** Why the prices on a courier-less location can't be saved, or null. */
export function locationFeesProblem(form: Record<DeliveryZone, string>): string | null {
  return deliveryFormProblem({ mode: "self", ...form });
}

// --- Checkout's side ----------------------------------------------------------

export type Place = { state?: string | null; country?: string | null };

const COUNTRY_ALIASES: Record<string, string> = { ng: "nigeria", nga: "nigeria" };

function countryKey(country: string | null | undefined): string {
  const c = (country ?? "").trim().toLowerCase();
  return COUNTRY_ALIASES[c] ?? c;
}

function stateKey(state: string | null | undefined): string {
  const s = (state ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+state$/, "")
    .replace(/\s+/g, " ");
  if (s === "abuja" || s === "federal capital territory" || s === "fct abuja") return "fct";
  return s;
}

/** Which of the seller's fees a delivery from `from` to `to` falls under.
 *  An unknown state counts as another state, never as "within": the seller
 *  is never charged their cheapest fee for a trip they can't place. Nor an
 *  unknown country: that's priced as another country. */
export function deliveryZone(from: Place, to: Place): DeliveryZone {
  const fromCountry = countryKey(from.country);
  const toCountry = countryKey(to.country);
  if (!toCountry || (fromCountry && fromCountry !== toCountry)) return "country_to_country";
  const fromState = stateKey(from.state);
  const toState = stateKey(to.state);
  if (!fromState || !toState || fromState !== toState) return "state_to_state";
  return "within_state";
}

const ZONE_PHRASE: Record<DeliveryZone, string> = {
  within_state: "within the seller's state",
  state_to_state: "to your state",
  country_to_country: "to your country",
};

/** The seller's fee for delivering these products to that zone: the highest
 *  of theirs (one trip carries them all), or which product doesn't go there. */
export function selfDeliveryFee(
  products: { title: string; fees: SelfDeliveryFees }[],
  zone: DeliveryZone,
): { ok: true; kobo: number } | { ok: false; error: string } {
  let kobo = 0;
  for (const p of products) {
    const fee = p.fees[zone];
    if (fee == null) {
      return { ok: false, error: `The seller doesn't deliver ${p.title} ${ZONE_PHRASE[zone]}.` };
    }
    kobo = Math.max(kobo, fee);
  }
  return { ok: true, kobo };
}

/** serviceCode of the one delivery option a bag gets when the seller
 *  delivers everything in it -- there's no courier to choose. */
export const SELF_SERVICE_CODE = "self";

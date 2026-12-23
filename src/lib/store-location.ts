import type { DeliveryZone, SelfDeliveryFees } from "@/lib/product-delivery";

// A store's pickup location as its form edits it, and as store_locations keeps
// it. Two screens write one (LocationsListSheet, store.locations_.new).

export const NO_FEES: SelfDeliveryFees = {
  within_state: null,
  state_to_state: null,
  country_to_country: null,
};

export type StoreLocationValues = {
  id?: string;
  name: string;
  addressLine: string;
  addressLine2: string;
  city: string;
  state: string;
  country: string;
  postalCode: string;
  lat: number | null;
  lng: number | null;
  /** Directions for riders that don't belong in the address itself. */
  notes: string;
  /** Shipbubble's version of the address when it last checked out; null when
   *  it was never checked (older rows, or Shipbubble was down at save). */
  verifiedAddress: string | null;
  /** Couriers can't find this address and the seller saved it anyway: no
   *  automatic delivery from here (pickupPlaces in product-delivery.ts). */
  courierOff?: boolean;
  /** What the seller charges to deliver from here themselves, in kobo. */
  fees?: SelfDeliveryFees;
};

export function locationColumns(storeId: string, v: StoreLocationValues) {
  const fee = (zone: DeliveryZone) => (v.courierOff ? (v.fees?.[zone] ?? null) : null);
  return {
    store_id: storeId,
    name: v.name,
    address_line: v.addressLine || null,
    address_line2: v.addressLine2 || null,
    city: v.city || null,
    state: v.state || null,
    country: v.country || null,
    postal_code: v.postalCode || null,
    lat: v.lat,
    lng: v.lng,
    notes: v.notes || null,
    verified_address: v.verifiedAddress,
    address_verified_at: v.verifiedAddress ? new Date().toISOString() : null,
    courier_off: !!v.courierOff,
    self_delivery_within_state_kobo: fee("within_state"),
    self_delivery_state_to_state_kobo: fee("state_to_state"),
    self_delivery_country_to_country_kobo: fee("country_to_country"),
  };
}

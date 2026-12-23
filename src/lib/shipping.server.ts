import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { createMyAnonClient } from "@/lib/integrations/my-supabase/client";
import { packageItems, priceLines, type OrderLine, type PricedLine } from "@/lib/order-lines";
import { FALLBACK_WEIGHT_GRAMS } from "@/lib/typical-weight";
import { dropLocks, type DropLock } from "@/lib/drop-lock";
import { isBookingClaim, isUnconfirmedBooking } from "@/lib/booking-claim";
import { courierContactFrom, type CourierContact } from "@/lib/courier-contact";
import {
  DELIVERY_COLUMNS,
  SELF_SERVICE_CODE,
  deliveryModeOf,
  pickupPlaces,
  deliveryZone,
  feesOf,
  selfDeliveryFee,
  type DeliveryRow,
  type Place,
} from "@/lib/product-delivery";

// Server-only Shipbubble helpers shared by the rates route and order creation.
// Order creation re-prices delivery through the same function the checkout page
// used, so the amount charged can never be a number the browser made up.

const publicCatalogue = createMyAnonClient();
const BASE = "https://api.shipbubble.com/v1";
/** Only for an order placed before pieces carried a typical weight
 *  (typical-weight.ts): priceLines gives every new one a weight. */
const DEFAULT_WEIGHT_KG = FALLBACK_WEIGHT_GRAMS / 1000;
// Boxed clothing; a per-seller package size comes with the shipping settings.
const DEFAULT_BOX_CM = { length: 30, width: 25, height: 10 };

/** Shipbubble only takes a full name: at least two words, letters only ("John
 *  Doe"). A store called "Pami's world" or "Atelier 9" is cleaned to fit, and a
 *  single word gets "Store" appended so a one-word brand still validates. */
export function shipbubbleName(raw: string): string {
  const words = raw
    .replace(/[^\p{L}\s-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "Oakmonte Seller";
  if (words.length === 1) words.push("Store");
  return words.slice(0, 4).join(" ");
}

export class ShippingError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Shipbubble's own HTTP status, when it answered at all. A 4xx is a
     *  clear refusal (nothing bought); none or a 5xx is an unknown outcome. */
    readonly upstreamStatus?: number,
  ) {
    super(message);
  }
}

export async function shipbubble(path: string, init?: RequestInit) {
  // No key yet (buying switched on ahead of the live Shipbubble account): a
  // plain answer instead of Shipbubble's "unauthorized" reaching the buyer.
  // 503, not 502, so the order and quote routes pass the message through.
  if (!process.env.SHIPBUBBLE_API_KEY) {
    throw new ShippingError("Delivery opens soon. This store can't book couriers just yet.", 503);
  }
  const res = await fetch(`${BASE}${path}`, {
    // Never hang: a label call that outlived the booking claim could be
    // bought twice (booking-claim.ts). Well under CLAIM_TTL_MS.
    signal: AbortSignal.timeout(20_000),
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.SHIPBUBBLE_API_KEY}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  const payload = (await res.json().catch(() => null)) as {
    data?: unknown;
    message?: string;
  } | null;
  if (!res.ok || !payload?.data) {
    console.error("Shipbubble", path, res.status, payload);
    throw new ShippingError(payload?.message ?? `Shipbubble ${res.status}`, 502, res.status);
  }
  return payload.data as Record<string, unknown> & unknown[];
}

// Tomorrow in Lagos. Shipbubble rolls late requests to the next day anyway;
// asking for a real future date avoids a rejected "today".
function pickupDate() {
  const lagos = new Date(Date.now() + 60 * 60 * 1000);
  return new Date(lagos.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export type Courier = {
  courierId: string;
  serviceCode: string;
  name: string;
  price: number;
  eta: string | null;
};

/** One priced order line. Kept under its original name for the callers that
 *  still read a single `item`. */
export type PricedItem = PricedLine;

export type RatesInput = {
  addressCode: number;
  /** The buyer's state and country, for a seller's own delivery fees:
   *  only ever from a verified address token (address-place.server.ts). */
  shipTo?: Place;
  /** For the courier's rider (Shipbubble's delivery_instructions): placing an
   *  order asks them to collect the buyer's delivery code (delivery-code.ts).
   *  A quote leaves it out. It rides on the request_token the label is later
   *  bought with. */
  deliveryInstructions?: string;
} & ({ productId: string; variantId: string | null } | { lines: OrderLine[]; legacy?: boolean });

/** Prices every line from the database, then asks Shipbubble what delivering
 *  the whole parcel from the seller's pickup address costs.
 *
 *  Accepts one product (the Buy Now page) or a bag's lines for ONE store; a
 *  bag spanning stores is refused, since one courier pickup is one address.
 *  `item` is the first line, for callers written before the bag existed.
 *
 *  Products the seller delivers themselves (product-delivery.ts) leave the
 *  courier's parcel: their fee is the seller's, for the buyer's zone, added
 *  to every courier's price (`sellerDeliveryKobo`). A bag of nothing else
 *  gets one option, the seller's delivery, and no courier at all. */
export async function fetchRates(input: RatesInput): Promise<{
  item: PricedItem;
  items: PricedItem[];
  storeId: string;
  requestToken: string;
  couriers: Courier[];
  /** The seller's own-delivery part of every option's price, in kobo. */
  sellerDeliveryKobo: number;
  /** Products in the bag the seller delivers themselves. */
  selfProductIds: string[];
  /** True when the seller delivers the whole bag (no courier). */
  sellerDeliversAll: boolean;
}> {
  const legacy = "productId" in input ? true : (input.legacy ?? false);
  const lines: OrderLine[] =
    "productId" in input
      ? [{ productId: input.productId, variantId: input.variantId, quantity: 1 }]
      : input.lines;
  if (lines.length === 0) throw new ShippingError("There's nothing to check out.", 400);

  // Price only listings that a signed-out buyer can see. This applies the
  // moderation policies even for checkout links copied before a hide.
  const { data: products, error: catalogueError } = await publicCatalogue
    .from("products")
    .select(
      "id, title, product_type, store_id, status, product_variants(id, price, weight_grams, option1_value, option2_value, option3_value, main_image_url, stock_qty, continue_selling_out_of_stock)",
    )
    .in("id", [...new Set(lines.map((l) => l.productId))])
    .eq("status", "active");
  if (catalogueError) {
    console.error("fetchRates: public catalogue lookup failed", catalogueError);
    throw new ShippingError("Couldn’t check these products. Try again in a moment.", 503);
  }
  const priced = priceLines(lines, products, legacy);
  if (!priced.ok) throw new ShippingError(priced.error, priced.status);
  const { items, storeId } = priced;

  // Nothing in a drop that hasn't started can be bought (drop-lock.ts).
  // Every quote and every order passes here. A failed lookup refuses rather
  // than sells.
  let locks: Map<string, DropLock>;
  try {
    locks = await dropLocks(supabaseAdmin, [...new Set(items.map((i) => i.productId))]);
  } catch (err) {
    console.error("fetchRates: drop lock lookup failed", err);
    throw new ShippingError("Couldn't check this order. Try again in a moment.", 503);
  }
  const locked = items.find((i) => locks.has(i.productId));
  if (locked) {
    const lock = locks.get(locked.productId)!;
    throw new ShippingError(
      `${locked.title} is part of ${lock.dropTitle}, which hasn't started yet. You can buy it once the drop starts.`,
      409,
    );
  }

  const { data: deliveryRows } = await supabaseAdmin
    .from("products")
    .select(`id, ${DELIVERY_COLUMNS}`)
    .in("id", [...new Set(items.map((i) => i.productId))]);
  const delivery = new Map(
    ((deliveryRows ?? []) as (DeliveryRow & { id: string })[]).map((r) => [r.id, r]),
  );

  const [{ data: store }, locations] = await Promise.all([
    supabaseAdmin
      .from("stores")
      .select("brand_name, business_email, business_phone")
      .eq("id", storeId)
      .maybeSingle(),
    loadPickupPlaces(storeId),
  ]);
  // Couriers collect from `pickup`; the seller's own trips start at `loc`.
  const { courier: pickup, home: loc } = locations;
  if (!store || !loc) {
    throw new ShippingError(
      "This seller hasn't set a pickup address yet, so delivery can't be priced.",
      422,
    );
  }

  // No courier can find the seller: they deliver everything. A piece left on
  // automatic goes at the prices kept on their location, others at their own.
  const selfProductIds = [...delivery.values()]
    .filter((r) => !pickup || deliveryModeOf(r) === "self")
    .map((r) => r.id);
  const courierItems = items.filter((i) => !selfProductIds.includes(i.productId));

  let sellerDeliveryKobo = 0;
  if (selfProductIds.length > 0) {
    if (!input.shipTo) {
      throw new ShippingError("Check your address again so delivery can be priced.", 422);
    }
    const zone = deliveryZone(loc, input.shipTo);
    const fee = selfDeliveryFee(
      selfProductIds.map((id) => ({
        title: items.find((i) => i.productId === id)?.title ?? "This piece",
        fees: feesOf(
          deliveryModeOf(delivery.get(id)) === "self"
            ? delivery.get(id)!
            : { ...loc, delivery_mode: "self" },
        ),
      })),
      zone,
    );
    if (!fee.ok) throw new ShippingError(fee.error, 422);
    sellerDeliveryKobo = fee.kobo;
  }

  // The seller delivers everything: no courier to price or pick.
  if (courierItems.length === 0) {
    return {
      item: items[0],
      items,
      storeId,
      requestToken: "",
      couriers: [
        {
          courierId: SELF_SERVICE_CODE,
          serviceCode: SELF_SERVICE_CODE,
          name: `Delivered by ${store.brand_name ?? "the seller"}`,
          price: sellerDeliveryKobo / 100,
          eta: null,
        },
      ],
      sellerDeliveryKobo,
      selfProductIds,
      sellerDeliversAll: true,
    };
  }

  if (!pickup) throw new ShippingError("Couriers can't collect from this seller.", 422);
  // An address couriers couldn't find (api.shipping.address.ts): fine for a
  // seller who delivers, no use to a courier.
  if (input.addressCode <= 0) {
    throw new ShippingError(
      "Couriers couldn't find that address. Add the street, area and city.",
      422,
    );
  }
  const { requestToken, couriers } = await quoteCourier({
    store,
    loc: pickup,
    items: courierItems,
    addressCode: input.addressCode,
    deliveryInstructions: input.deliveryInstructions,
    sellerDeliveryKobo,
  });
  return {
    item: items[0],
    items,
    storeId,
    requestToken,
    couriers,
    sellerDeliveryKobo,
    selfProductIds,
    sellerDeliversAll: false,
  };
}

async function loadPickupPlaces(storeId: string) {
  const { data, error } = await supabaseAdmin
    .from("store_locations")
    .select(
      "address_line, address_line2, city, state, country, lat, lng, courier_off, self_delivery_within_state_kobo, self_delivery_state_to_state_kobo, self_delivery_country_to_country_kobo",
    )
    .eq("store_id", storeId)
    .order("created_at", { ascending: true });
  if (error) {
    console.error("pickup locations lookup failed", error);
    throw new ShippingError("Couldn't price delivery. Try again in a moment.", 503);
  }
  return pickupPlaces(data);
}

type StoreRow = {
  brand_name: string | null;
  business_email: string | null;
  business_phone: string | null;
};
type LocRow = {
  address_line: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  lat: number | null;
  lng: number | null;
};

/** Asks Shipbubble what carrying `items` from the store's pickup address to
 *  `addressCode` costs. Used at checkout (fetchRates) and again when a paid
 *  order's checkout quote has expired before the courier is booked
 *  (requoteCourierForOrder). */
export async function quoteCourier(args: {
  store: StoreRow;
  loc: LocRow;
  items: PricedLine[];
  addressCode: number;
  deliveryInstructions?: string;
  /** Added to every courier's price, so each option is the buyer's whole
   *  delivery charge (the seller's own part included). */
  sellerDeliveryKobo: number;
}): Promise<{ requestToken: string; couriers: Courier[] }> {
  const { store, loc } = args;
  const senderAddress = [loc.address_line, loc.address_line2, loc.city, loc.state, loc.country]
    .filter(Boolean)
    .join(", ");
  const sender = await shipbubble("/shipping/address/validate", {
    method: "POST",
    body: JSON.stringify({
      name: shipbubbleName(store.brand_name ?? "Oakmonte seller"),
      email: store.business_email ?? "orders@oakmonte.store",
      phone: store.business_phone ?? "08000000000",
      address: senderAddress,
      ...(loc.lat != null && loc.lng != null ? { latitude: loc.lat, longitude: loc.lng } : {}),
    }),
  });

  const cats = (await shipbubble("/shipping/labels/categories")) as unknown as {
    category_id: number;
    category: string;
  }[];
  const category = cats.find((c) => /fashion|cloth|apparel|wear/i.test(c.category)) ?? cats[0];

  const fetchRatesWith = (instructions?: string) =>
    shipbubble("/shipping/fetch_rates", {
      method: "POST",
      body: JSON.stringify({
        sender_address_code: sender.address_code,
        reciever_address_code: args.addressCode,
        pickup_date: pickupDate(),
        category_id: category.category_id,
        package_items: packageItems(args.items, DEFAULT_WEIGHT_KG),
        package_dimension: DEFAULT_BOX_CM,
        ...(instructions ? { delivery_instructions: instructions } : {}),
      }),
    });
  let rates: Awaited<ReturnType<typeof fetchRatesWith>>;
  try {
    rates = await fetchRatesWith(args.deliveryInstructions);
  } catch (err) {
    // The note is a nice-to-have; an order must never fail over it. Asked
    // again without it (the buyer can still confirm delivery themselves).
    if (!args.deliveryInstructions) throw err;
    console.error("Shipbubble refused the delivery note; asking again without it", err);
    rates = await fetchRatesWith();
  }

  // A courier without a real price is dropped: falling back to 0 would let
  // the buyer ship free while the wallet is debited the courier's charge.
  const pricedCouriers = ((rates.couriers as Record<string, unknown>[]) ?? []).filter((c) => {
    const base = Number(c.rate_card_amount ?? c.total);
    return Number.isFinite(base) && base > 0;
  });
  const couriers: Courier[] = pricedCouriers.map((c) => ({
    courierId: String(c.courier_id ?? ""),
    serviceCode: String(c.service_code ?? ""),
    name: String(c.courier_name ?? c.name ?? "Courier"),
    // rate_card_amount is what the buyer is shown; total is what the Shipbubble
    // wallet is debited. They differ only with own courier accounts.
    // Plus the seller's fee for what they deliver themselves, so each option
    // shows what the buyer actually pays for delivery.
    price: Number(c.rate_card_amount ?? c.total) + args.sellerDeliveryKobo / 100,
    eta:
      typeof c.delivery_eta === "string"
        ? c.delivery_eta
        : ((c.delivery_eta_time as string) ?? null),
  }));
  if (couriers.length === 0) {
    throw new ShippingError("No couriers can deliver to that address right now.", 422);
  }
  return { requestToken: String(rates.request_token), couriers };
}

/** A fresh quote for a paid order's courier part, from what the order itself
 *  recorded (its pieces, weights and address) -- not the live catalogue, so a
 *  product edited, sold out or hidden since doesn't stop its delivery. */
export async function requoteCourierForOrder(order: {
  id: string;
  store_id: string;
  ship_to: unknown;
  seller_delivery_kobo: number | null;
  deliveryInstructions?: string;
}): Promise<{ requestToken: string; couriers: Courier[] }> {
  const addressCode = Number((order.ship_to as { addressCode?: unknown } | null)?.addressCode);
  if (!Number.isFinite(addressCode) || addressCode <= 0) {
    throw new ShippingError("This order has no delivery address to quote.", 422);
  }
  const [{ data: rows }, { data: store }, { courier: loc }] = await Promise.all([
    supabaseAdmin
      .from("order_items")
      .select(
        "product_id, variant_id, title, unit_price_kobo, quantity, weight_grams, self_delivered",
      )
      .eq("order_id", order.id),
    supabaseAdmin
      .from("stores")
      .select("brand_name, business_email, business_phone")
      .eq("id", order.store_id)
      .maybeSingle(),
    loadPickupPlaces(order.store_id),
  ]);
  if (!store || !loc) {
    throw new ShippingError(
      "Couriers have no pickup address they can find, so this one is yours to deliver.",
      422,
    );
  }
  const items: PricedLine[] = (rows ?? [])
    .filter((r) => !r.self_delivered)
    .map((r) => ({
      productId: r.product_id ?? "",
      variantId: r.variant_id ?? "",
      storeId: order.store_id,
      title: r.title ?? "Item",
      variantLabel: null,
      imageUrl: null,
      unitPrice: r.unit_price_kobo / 100,
      quantity: r.quantity,
      weightGrams: r.weight_grams,
      stock: null,
    }));
  if (items.length === 0) throw new ShippingError("Nothing on this order goes by courier.", 422);
  return quoteCourier({
    store,
    loc,
    items,
    addressCode,
    deliveryInstructions: order.deliveryInstructions,
    sellerDeliveryKobo: order.seller_delivery_kobo ?? 0,
  });
}

/** The rider's (once assigned) and courier's phone for a booked shipment, for
 *  the buyer's order page. Read live, so a rider assigned after booking shows
 *  up; null on anything going wrong -- the page still has its tracking link. */
export async function loadCourierContact(
  shipbubbleOrderId: string,
): Promise<CourierContact | null> {
  if (!process.env.SHIPBUBBLE_API_KEY) return null;
  if (isBookingClaim(shipbubbleOrderId) || isUnconfirmedBooking(shipbubbleOrderId)) return null;
  try {
    const res = await fetch(
      `${BASE}/shipping/labels/list/${encodeURIComponent(shipbubbleOrderId)}`,
      {
        headers: { Authorization: `Bearer ${process.env.SHIPBUBBLE_API_KEY ?? ""}` },
        signal: AbortSignal.timeout(4_000),
      },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: unknown };
    return courierContactFrom(body.data);
  } catch {
    return null;
  }
}

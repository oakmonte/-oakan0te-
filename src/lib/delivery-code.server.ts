import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { recordOrderEvent } from "@/lib/order-events.server";
import {
  collectedSinceCancel,
  markDelivered,
  releaseHeldPayout,
} from "@/lib/delivery-release.server";
import { isSelfDelivered, SELF_DELIVERY_METHOD } from "@/lib/self-delivery";
import {
  MAX_CODE_ATTEMPTS,
  MAX_PICKUP_ATTEMPTS,
  isDeliveryCode,
  isPickupCode,
  isRiderKey,
  newDeliveryCode,
  newPickupCode,
  newRiderKey,
  sameCode,
} from "@/lib/delivery-code";

// The database side of delivery codes (delivery-code.ts explains the idea).
// order_delivery_codes (migration 20261208140000_delivery_codes.sql) is
// service-role only. Every reader below degrades to "no code" rather than
// failing the screen it rides on: an order without a code still completes the
// older ways (the buyer's "I've received it", the courier, the auto-release).

type CodeRow = {
  order_id: string;
  code: string;
  rider_key: string;
  attempts: number;
  confirmed_at: string | null;
  pickup_code: string;
  pickup_attempts: number;
  collected_at: string | null;
};

const COLUMNS =
  "order_id, code, rider_key, attempts, confirmed_at, pickup_code, pickup_attempts, collected_at";

// Not in the generated types until they're regenerated after the migration;
// read untyped, as CodeRow.
const codes = () => (supabaseAdmin as unknown as SupabaseClient).from("order_delivery_codes");

export async function loadDeliveryCode(orderId: string): Promise<CodeRow | null> {
  try {
    const { data, error } = await codes().select(COLUMNS).eq("order_id", orderId).maybeSingle();
    if (error) {
      console.error("delivery code read failed", orderId, error.message);
      return null;
    }
    return (data as CodeRow | null) ?? null;
  } catch (err) {
    console.error("delivery code read failed", orderId, err);
    return null;
  }
}

/** The order's code, made now if it has none (orders from before codes, or
 *  one whose insert failed at checkout). `riderKey` is the one checkout
 *  already put in the courier's note. Null only if the table can't be
 *  reached. */
export async function ensureDeliveryCode(
  orderId: string,
  riderKey?: string,
): Promise<CodeRow | null> {
  const existing = await loadDeliveryCode(orderId);
  if (existing) return existing;
  try {
    const { error } = await codes().upsert(
      {
        order_id: orderId,
        code: newDeliveryCode(),
        pickup_code: newPickupCode(),
        rider_key: riderKey && isRiderKey(riderKey) ? riderKey : newRiderKey(),
      },
      // Two screens loading at once: the first one's code stands.
      { onConflict: "order_id", ignoreDuplicates: true },
    );
    if (error) {
      console.error("delivery code not created", orderId, error.message);
      return null;
    }
  } catch (err) {
    console.error("delivery code not created", orderId, err);
    return null;
  }
  return loadDeliveryCode(orderId);
}

/** The seller's side of a courier order's pickup: the PIN to hand the rider,
 *  until the rider has entered it. Null for an order the seller delivers. */
export function pickupForSeller(
  row: CodeRow | null,
  order: { status: string; delivery_method: string | null },
): { pin: string | null; collectedAt: string | null } | null {
  if (!row || isSelfDelivered(order.delivery_method)) return null;
  if (row.collected_at) return { pin: null, collectedAt: row.collected_at };
  return codeIsLive(order.status) ? { pin: row.pickup_code, collectedAt: null } : null;
}

/** Statuses in which the buyer's code is still to be given at the door. */
export function codeIsLive(status: string): boolean {
  return status === "paid" || status === "shipped";
}

type RiderOrder = {
  id: string;
  status: string;
  delivery_method: string | null;
  shipbubble_order_id: string | null;
  store_id: string | null;
};

async function loadByKey(riderKey: string): Promise<{ row: CodeRow; order: RiderOrder } | null> {
  if (!isRiderKey(riderKey)) return null;
  try {
    const { data, error } = await codes().select(COLUMNS).eq("rider_key", riderKey).maybeSingle();
    if (error || !data) return null;
    const row = data as CodeRow;
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id, status, delivery_method, shipbubble_order_id, store_id")
      .eq("id", row.order_id)
      .maybeSingle();
    return order ? { row, order } : null;
  } catch (err) {
    console.error("rider link read failed", err);
    return null;
  }
}

/** The rider link for an order number (the 8 characters on receipts, which
 *  are the start of the order's id), for a rider who opened oakmonte.store/rider
 *  without a link. Only orders that have a delivery code; null when there's
 *  none, or when two orders share the number (vanishingly rare -- the rider
 *  then needs the link itself). */
export async function riderKeyForOrderNumber(orderNumber: string): Promise<string | null> {
  if (!/^[0-9A-F]{8}$/.test(orderNumber)) return null;
  const lo = orderNumber.toLowerCase();
  try {
    // A uuid range covers every id starting with those 8 characters.
    const { data: orders, error } = await supabaseAdmin
      .from("orders")
      .select("id")
      .gte("id", `${lo}-0000-0000-0000-000000000000`)
      .lte("id", `${lo}-ffff-ffff-ffff-ffffffffffff`)
      .limit(2);
    if (error || orders?.length !== 1) return null;
    const row = await loadDeliveryCode(orders[0].id);
    return row?.rider_key ?? null;
  } catch (err) {
    console.error("rider order lookup failed", err);
    return null;
  }
}

async function hasEvent(orderId: string, kind: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("order_events")
    .select("id")
    .eq("order_id", orderId)
    .eq("kind", kind)
    .limit(1);
  return !!data?.length;
}

async function sellerPaid(orderId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("payout_ledger")
    .select("id")
    .eq("order_id", orderId)
    .eq("kind", "seller")
    .limit(1);
  return !!data?.length;
}

/** Where a rider link stands. */
export type RiderState =
  /** A courier order not collected yet: waiting for the seller's pickup PIN. */
  | "collect"
  /** Too many wrong pickup PINs. */
  | "collect_locked"
  /** Waiting for the buyer's code. */
  | "ready"
  /** Delivered and confirmed: nothing left to do. */
  | "done"
  /** Paid but the courier is still to collect it. */
  | "not_sent"
  /** Declined, cancelled or refunded. */
  | "closed"
  /** The buyer reported a problem; support settles it. */
  | "disputed"
  /** Five tries at the buyer's code used up. */
  | "locked";

/** A courier's rider collects it from the seller, so the pickup PIN comes
 *  first. The seller handing it over themselves (self-delivery, or a paid
 *  order they deliver before booking anyone) has no pickup to confirm. */
function needsPickup(row: CodeRow, order: RiderOrder): boolean {
  return order.status === "shipped" && !isSelfDelivered(order.delivery_method) && !row.collected_at;
}

async function stateOf(row: CodeRow, order: RiderOrder): Promise<RiderState> {
  if (row.confirmed_at) return "done";
  switch (order.status) {
    case "paid":
      // Paid and not booked: the seller (or their own rider) is handing it
      // over. Booked with the courier: that's still to be collected.
      if (order.shipbubble_order_id) return "not_sent";
      break;
    case "shipped":
      break;
    case "delivered":
      if (await sellerPaid(order.id)) return "done";
      if (await hasEvent(order.id, "disputed")) return "disputed";
      break;
    default:
      return "closed";
  }
  if (needsPickup(row, order)) {
    return row.pickup_attempts >= MAX_PICKUP_ATTEMPTS ? "collect_locked" : "collect";
  }
  return row.attempts >= MAX_CODE_ATTEMPTS ? "locked" : "ready";
}

export type RiderView = {
  state: RiderState;
  storeName: string | null;
  itemCount: number;
  firstItem: string | null;
  triesLeft: number;
};

/** What the rider page shows: the store and what's in the parcel, so the
 *  rider knows it's the right link -- never the buyer's details or the code. */
export async function riderView(riderKey: string): Promise<RiderView | null> {
  const found = await loadByKey(riderKey);
  if (!found) return null;
  const { row, order } = found;
  const [state, { data: items }, { data: store }] = await Promise.all([
    stateOf(row, order),
    supabaseAdmin.from("order_items").select("title, quantity").eq("order_id", order.id),
    order.store_id
      ? supabaseAdmin.from("stores").select("brand_name").eq("id", order.store_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  return {
    state,
    storeName: store?.brand_name ?? null,
    itemCount: (items ?? []).reduce((n, i) => n + (i.quantity ?? 1), 0),
    firstItem: items?.[0]?.title ?? null,
    // For the step the link is on.
    triesLeft:
      state === "collect"
        ? Math.max(0, MAX_PICKUP_ATTEMPTS - row.pickup_attempts)
        : Math.max(0, MAX_CODE_ATTEMPTS - row.attempts),
  };
}

/** Counts one try before it's compared: a compare-and-set on the count, so a
 *  burst of parallel guesses still gets only the allowed number of
 *  comparisons. False when another try landed first (this one wasn't
 *  compared, so it costs nothing) or the write failed. */
async function countTry(
  row: CodeRow,
  column: "attempts" | "pickup_attempts",
  doneColumn: "confirmed_at" | "collected_at",
): Promise<boolean> {
  const { data, error } = await codes()
    .update({ [column]: row[column] + 1 })
    .eq("order_id", row.order_id)
    .eq(column, row[column])
    .is(doneColumn, null)
    .select("order_id");
  if (error) console.error("rider try not counted", row.order_id, column, error.message);
  return !error && !!data?.length;
}

/** The rider typed the seller's pickup PIN at collection. The right one
 *  records the pickup (a "picked_up" event, which also starts a courier
 *  order's auto-release clock) and opens the delivery step. */
export async function confirmPickup(riderKey: string, typed: string): Promise<RiderResult> {
  const found = await loadByKey(riderKey);
  if (!found) return { ok: false, state: "not_found" };
  const { row, order } = found;
  const state = await stateOf(row, order);
  if (state !== "collect") return { ok: false, state };
  if (!isPickupCode(typed)) {
    return { ok: false, state: "wrong", triesLeft: MAX_PICKUP_ATTEMPTS - row.pickup_attempts };
  }
  if (!(await countTry(row, "pickup_attempts", "collected_at"))) {
    return { ok: false, state: "busy" };
  }
  if (!sameCode(typed, row.pickup_code)) {
    const triesLeft = MAX_PICKUP_ATTEMPTS - (row.pickup_attempts + 1);
    return triesLeft > 0
      ? { ok: false, state: "wrong", triesLeft }
      : { ok: false, state: "collect_locked", triesLeft: 0 };
  }
  await codes()
    .update({ collected_at: new Date().toISOString() })
    .eq("order_id", row.order_id)
    .is("collected_at", null);
  if (!(await collectedSinceCancel(order.id))) {
    await recordOrderEvent(order.id, "picked_up", "Collected by the rider with the seller's PIN");
  }
  return { ok: true };
}

export type RiderResult =
  | { ok: true }
  | { ok: false; state: RiderState | "wrong" | "busy" | "not_found"; triesLeft?: number };

/** The rider typed the buyer's code. Every try is counted before it's
 *  compared (countTry), so MAX_CODE_ATTEMPTS comparisons in all. The right
 *  code delivers the order and pays the seller. */
export async function confirmWithCode(riderKey: string, typed: string): Promise<RiderResult> {
  const found = await loadByKey(riderKey);
  if (!found) return { ok: false, state: "not_found" };
  const { row, order } = found;
  const state = await stateOf(row, order);
  if (state !== "ready") return { ok: false, state };
  if (!isDeliveryCode(typed)) {
    return { ok: false, state: "wrong", triesLeft: MAX_CODE_ATTEMPTS - row.attempts };
  }

  if (!(await countTry(row, "attempts", "confirmed_at"))) return { ok: false, state: "busy" };

  if (!sameCode(typed, row.code)) {
    const triesLeft = MAX_CODE_ATTEMPTS - (row.attempts + 1);
    return triesLeft > 0
      ? { ok: false, state: "wrong", triesLeft }
      : { ok: false, state: "locked", triesLeft: 0 };
  }

  await codes()
    .update({ confirmed_at: new Date().toISOString() })
    .eq("order_id", row.order_id)
    .is("confirmed_at", null);
  const note = "Confirmed with the buyer's delivery code";

  if (order.status === "paid") {
    // Handed over before the seller tapped "I've sent it": exactly what that
    // button does (api.store.orders.$orderId.self-deliver), then delivered.
    const { data: sent } = await supabaseAdmin
      .from("orders")
      .update({
        status: "shipped",
        delivery_method: SELF_DELIVERY_METHOD,
        courier_name: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", order.id)
      .eq("status", "paid")
      .is("shipbubble_order_id", null)
      .select("id");
    if (sent?.length) await recordOrderEvent(order.id, "shipped", "Handed over in person");
  }
  if (order.status === "delivered") {
    await releaseHeldPayout(order.id, note);
  } else {
    await markDelivered(order.id, note);
  }
  return { ok: true };
}

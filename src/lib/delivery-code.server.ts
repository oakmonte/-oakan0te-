import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { recordOrderEvent } from "@/lib/order-events.server";
import {
  collectedSinceCancel,
  markDelivered,
  releaseHeldPayout,
} from "@/lib/delivery-release.server";
import { isSelfDelivered, SELF_DELIVERY_METHOD } from "@/lib/self-delivery";
import { RIDER_WRONG_PER_HOUR, isCode, newCode, newRiderKey, sameCode } from "@/lib/delivery-code";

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

/** The order's codes, made now if it has none (orders from before codes, or
 *  one whose insert failed at checkout). Codes are unique across all orders
 *  (the rider page finds an order by its code alone), so a clash with another
 *  order's code -- about one in a million per code at today's volume -- just
 *  draws again. Null only if the table can't be reached. */
export async function ensureDeliveryCode(orderId: string): Promise<CodeRow | null> {
  const existing = await loadDeliveryCode(orderId);
  if (existing) return existing;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const { error } = await codes().upsert(
        {
          order_id: orderId,
          code: newCode(),
          pickup_code: newCode(),
          rider_key: newRiderKey(),
        },
        // Two screens loading at once: the first one's code stands.
        { onConflict: "order_id", ignoreDuplicates: true },
      );
      if (!error) break;
      // 23505: a code (or key) already belongs to another order. Draw again.
      if (error.code !== "23505") {
        console.error("delivery code not created", orderId, error.message);
        return null;
      }
    } catch (err) {
      console.error("delivery code not created", orderId, err);
      return null;
    }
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
};

/** The order a code belongs to. Pickup PINs and delivery codes are looked up
 *  only in their own column, so the seller's PIN can never deliver. */
async function loadByCode(
  column: "pickup_code" | "code",
  typed: string,
): Promise<{ row: CodeRow; order: RiderOrder } | null> {
  if (!isCode(typed)) return null;
  const { data, error } = await codes().select(COLUMNS).eq(column, typed).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as CodeRow;
  // Compared again in constant time: the lookup is an index hit, and this
  // keeps a near-miss from ever counting as a match.
  if (!sameCode(typed, row[column])) return null;
  const { data: order, error: orderError } = await supabaseAdmin
    .from("orders")
    .select("id, status, delivery_method, shipbubble_order_id")
    .eq("id", row.order_id)
    .maybeSingle();
  if (orderError) throw new Error(orderError.message);
  return order ? { row, order } : null;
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

/** Where an order stands for the rider. */
export type RiderState =
  /** A courier order not collected yet: waiting for the seller's pickup PIN. */
  | "collect"
  /** Waiting for the buyer's code. */
  | "ready"
  /** Delivered and confirmed: nothing left to do. */
  | "done"
  /** Paid but the courier is still to collect it. */
  | "not_sent"
  /** Declined, cancelled or refunded. */
  | "closed"
  /** The buyer reported a problem; support settles it. */
  | "disputed";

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
  return needsPickup(row, order) ? "collect" : "ready";
}

const rpc = () => supabaseAdmin as unknown as SupabaseClient;

/** Counts one try for this network before the code is looked up
 *  (rider_note_try, atomic per network). Null when the network is already at
 *  RIDER_WRONG_PER_HOUR. `who` is a hash of the address (riderWho). */
async function noteTry(who: string): Promise<{ id: number; triesLeft: number } | null> {
  const { data, error } = await rpc().rpc("rider_note_try", {
    p_who: who,
    p_cap: RIDER_WRONG_PER_HOUR,
  });
  if (error) throw new Error(error.message);
  const row = (data as { try_id: number; tries_left: number }[] | null)?.[0];
  return row ? { id: row.try_id, triesLeft: row.tries_left } : null;
}

/** A right code doesn't count against the network. */
async function forgetTry(id: number): Promise<void> {
  const { error } = await rpc().rpc("rider_forget_try", { p_id: id });
  if (error) console.error("rider try not forgotten", error.message);
}

/** A network address as the rider page stores it: a SHA-256, so the table
 *  never holds anyone's IP. */
export async function riderWho(address: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`rider:${address}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

export type RiderMode = "collect" | "deliver";

export type RiderResult =
  | { ok: true; mode: RiderMode }
  /** No order has that code (or it's the other mode's code). */
  | { ok: false; state: "wrong"; triesLeft: number }
  /** Too many wrong codes from this network in the last hour. */
  | { ok: false; state: "limited" }
  /** Right code, but the order isn't at this step (or is finished). */
  | { ok: false; state: RiderState }
  /** The database couldn't be reached. */
  | { ok: false; state: "busy" };

/** The rider page: Collect with the seller's pickup PIN, or Deliver with the
 *  buyer's code. The code alone finds the order. Every try is counted against
 *  the network before anything is looked up, and forgotten again only when it
 *  was right, so RIDER_WRONG_PER_HOUR wrong codes an hour is a hard cap however
 *  the guesses are spread across orders or sent in parallel. */
export async function riderConfirm(
  mode: RiderMode,
  typed: string,
  who: string,
): Promise<RiderResult> {
  let found: { row: CodeRow; order: RiderOrder } | null;
  try {
    const counted = await noteTry(who);
    if (!counted) return { ok: false, state: "limited" };
    found = await loadByCode(mode === "collect" ? "pickup_code" : "code", typed);
    if (!found) {
      return counted.triesLeft > 0
        ? { ok: false, state: "wrong", triesLeft: counted.triesLeft }
        : { ok: false, state: "limited" };
    }
    await forgetTry(counted.id);
  } catch (err) {
    console.error("rider code check failed", err);
    return { ok: false, state: "busy" };
  }

  const { row, order } = found;
  const state = await stateOf(row, order);

  if (mode === "collect") {
    if (state !== "collect") return { ok: false, state };
    await codes()
      .update({ collected_at: new Date().toISOString() })
      .eq("order_id", row.order_id)
      .is("collected_at", null);
    if (!(await collectedSinceCancel(order.id))) {
      await recordOrderEvent(order.id, "picked_up", "Collected by the rider with the seller's PIN");
    }
    return { ok: true, mode };
  }

  if (state !== "ready") return { ok: false, state };
  const { data: claimed } = await codes()
    .update({ confirmed_at: new Date().toISOString() })
    .eq("order_id", row.order_id)
    .is("confirmed_at", null)
    .select("order_id");
  // Two taps at once: the first one delivers.
  if (!claimed?.length) return { ok: false, state: "done" };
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
  return { ok: true, mode };
}

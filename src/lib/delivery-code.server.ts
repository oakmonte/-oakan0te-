import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { recordOrderEvent } from "@/lib/order-events.server";
import { markDelivered, releaseHeldPayout } from "@/lib/delivery-release.server";
import { isSelfDelivered, SELF_DELIVERY_METHOD } from "@/lib/self-delivery";
import {
  NETWORK_WRONG_PER_HOUR,
  RIDER_WRONG_PER_HOUR,
  SELLER_CODE_TRIES,
  DELIVER_WRONG_PER_ORDER,
  isCode,
  newCode,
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
  /** The phone that collected it (riderDevice), or null. */
  rider_device: string | null;
};

const COLUMNS =
  "order_id, code, rider_key, attempts, confirmed_at, pickup_code, pickup_attempts, collected_at, rider_device";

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
 *  one whose insert failed at checkout). Codes are unique among orders still
 *  waiting for delivery (the pickup PIN alone finds its order), so a clash
 *  with another live order's code just draws again. Null only if the table
 *  can't be reached. */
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

/** The seller's side of the pickup: the PIN to hand whoever delivers it (the
 *  courier's rider, or a rider of the seller's own), until a rider has entered
 *  it. A seller delivering in person doesn't need it: they type the buyer's
 *  code on their order page (sellerConfirm). */
export function pickupForSeller(
  row: CodeRow | null,
  order: { status: string; delivery_method: string | null },
): { pin: string | null; collectedAt: string | null } | null {
  if (!row) return null;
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

async function loadOrder(orderId: string): Promise<RiderOrder | null> {
  const { data, error } = await supabaseAdmin
    .from("orders")
    .select("id, status, delivery_method, shipbubble_order_id")
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** The live order a pickup PIN belongs to (unique among live orders). Only the
 *  pickup column is searched, so a buyer's code can never collect. */
async function loadByPickup(typed: string): Promise<{ row: CodeRow; order: RiderOrder } | null> {
  if (!isCode(typed)) return null;
  const { data, error } = await codes()
    .select(COLUMNS)
    .eq("pickup_code", typed)
    .is("confirmed_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as CodeRow;
  // Compared again in constant time: the lookup is an index hit, and this
  // keeps a near-miss from ever counting as a match.
  if (!sameCode(typed, row.pickup_code)) return null;
  const order = await loadOrder(row.order_id);
  return order ? { row, order } : null;
}

/** The orders this phone collected that still wait for the buyer's code. */
async function loadForDevice(device: string): Promise<CodeRow[]> {
  const { data, error } = await codes()
    .select(COLUMNS)
    .eq("rider_device", device)
    .is("confirmed_at", null)
    .limit(100);
  if (error) throw new Error(error.message);
  return (data as CodeRow[] | null) ?? [];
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
  | "disputed"
  /** It couldn't be saved. Nothing changed: the same code works again. */
  | "busy";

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

/** Counts one try by `who` before the code is looked up (rider_note_try,
 *  atomic per `who`). Null when they're already at `cap` for the hour. */
async function noteTry(
  who: string,
  cap: number,
): Promise<{ id: number; triesLeft: number } | null> {
  const { data, error } = await rpc().rpc("rider_note_try", {
    p_who: who,
    p_cap: cap,
  });
  if (error) throw new Error(error.message);
  const row = (data as { try_id: number; tries_left: number }[] | null)?.[0];
  return row ? { id: row.try_id, triesLeft: row.tries_left } : null;
}

/** Whether this phone has ever collected an order: a real rider's, which
 *  other people's wrong PINs on the same network must not lock out. */
async function hasCollected(device: string): Promise<boolean> {
  const { data, error } = await codes().select("order_id").eq("rider_device", device).limit(1);
  if (error) throw new Error(error.message);
  return !!data?.length;
}

/** A right code doesn't count against anyone. */
async function forgetTry(id: number): Promise<void> {
  const { error } = await rpc().rpc("rider_forget_try", { p_id: id });
  if (error) console.error("rider try not forgotten", error.message);
}

/** A network address as the rider page stores it: a SHA-256, so the table
 *  never holds anyone's IP. */
export function riderWho(address: string): Promise<string> {
  return sha256(`rider:${address}`);
}

/** The rider's phone as the database stores it: a SHA-256 of the cookie the
 *  rider page sets (api.rider.ts), so the table never holds the cookie. */
export function riderDevice(token: string): Promise<string> {
  return sha256(`rider-device:${token}`);
}

async function sha256(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

export type RiderMode = "collect" | "deliver";

export type RiderResult =
  | { ok: true; mode: RiderMode }
  /** No order has that code (or it's the other mode's code). */
  | { ok: false; state: "wrong"; triesLeft: number }
  /** Too many wrong codes in the last hour. */
  | { ok: false; state: "limited" }
  /** Deliver on a phone that hasn't collected any order still out. */
  | { ok: false; state: "no_pickup" }
  /** Right code, but the order isn't at this step (or is finished), or it
   *  couldn't be saved ("busy"). */
  | { ok: false; state: RiderState };

/** The rider page. Collect: the seller's pickup PIN finds the order and ties
 *  it to this phone (`device`). Deliver: the buyer's code is checked only
 *  against orders this phone collected. Every try is counted before anything
 *  is compared and forgotten again only when it was right, so the caps hold
 *  however the guesses are spread or sent in parallel: RIDER_WRONG_PER_HOUR
 *  per phone for Collect (and NETWORK_WRONG_PER_HOUR per network for phones
 *  that have never collected), DELIVER_WRONG_PER_ORDER per collected order for
 *  Deliver. A phone that collected nothing can't confirm anything, so six
 *  digits are enough. */
export async function riderConfirm(
  mode: RiderMode,
  typed: string,
  who: string,
  device: string,
): Promise<RiderResult> {
  return mode === "collect" ? riderCollect(typed, who, device) : riderDeliver(typed, device);
}

async function riderCollect(typed: string, who: string, device: string): Promise<RiderResult> {
  let found: { row: CodeRow; order: RiderOrder } | null;
  try {
    const counted = await noteTry(`collect:${device}`, RIDER_WRONG_PER_HOUR);
    if (!counted) return { ok: false, state: "limited" };
    // A phone nobody knows could be one person clearing their cookie between
    // guesses, so its network is counted too.
    const known = await hasCollected(device);
    const network = known ? null : await noteTry(who, NETWORK_WRONG_PER_HOUR);
    if (!known && !network) return { ok: false, state: "limited" };
    found = await loadByPickup(typed);
    if (!found) {
      return counted.triesLeft > 0
        ? { ok: false, state: "wrong", triesLeft: counted.triesLeft }
        : { ok: false, state: "limited" };
    }
    await forgetTry(counted.id);
    if (network) await forgetTry(network.id);
  } catch (err) {
    console.error("rider pickup check failed", err);
    return { ok: false, state: "busy" };
  }

  const { row, order } = found;
  const state = await stateOf(row, order);
  // "ready" too: the seller's own rider collecting a paid order, or the same
  // rider entering the PIN again on a new phone (theirs died) -- both just
  // tie the order to this phone.
  if (state !== "collect" && state !== "ready") return { ok: false, state };
  const firstPickup = !row.collected_at;
  const { error } = await codes()
    .update({
      rider_device: device,
      ...(firstPickup ? { collected_at: new Date().toISOString() } : {}),
    })
    .eq("order_id", row.order_id)
    .is("confirmed_at", null);
  if (error) {
    console.error("rider pickup not saved", row.order_id, error.message);
    return { ok: false, state: "busy" };
  }
  // collected_at is the whole record. No "picked_up" event: that starts the
  // clock that pays the seller, and only the courier's own report may
  // (markCollected) -- anyone holding the PIN, the seller included, can do this.
  return { ok: true, mode: "collect" };
}

async function riderDeliver(typed: string, device: string): Promise<RiderResult> {
  let match: CodeRow | undefined;
  try {
    const mine = await loadForDevice(device);
    if (!mine.length) return { ok: false, state: "no_pickup" };
    const counted = await noteTry(`deliver:${device}`, DELIVER_WRONG_PER_ORDER * mine.length);
    if (!counted) return { ok: false, state: "limited" };
    // Each order also has its own budget, whichever phone guesses. Without it
    // the seller (who holds the pickup PIN) could collect on phone after fresh
    // phone -- each a new device budget -- and keep guessing one buyer's code.
    const open: CodeRow[] = [];
    const orderTries: number[] = [];
    for (const row of mine) {
      const t = await noteTry(`deliver-order:${row.order_id}`, DELIVER_WRONG_PER_ORDER);
      if (!t) continue;
      open.push(row);
      orderTries.push(t.id);
    }
    if (!open.length) return { ok: false, state: "limited" };
    match = isCode(typed) ? open.find((row) => sameCode(typed, row.code)) : undefined;
    if (!match) {
      return counted.triesLeft > 0
        ? { ok: false, state: "wrong", triesLeft: counted.triesLeft }
        : { ok: false, state: "limited" };
    }
    await forgetTry(counted.id);
    for (const id of orderTries) await forgetTry(id);
  } catch (err) {
    console.error("rider code check failed", err);
    return { ok: false, state: "busy" };
  }
  const order = await loadOrder(match.order_id).catch(() => null);
  if (!order) return { ok: false, state: "busy" };
  const result = await confirmDelivery(match, order);
  return result === "ok" ? { ok: true, mode: "deliver" } : { ok: false, state: result };
}

export type SellerConfirmResult =
  | { ok: true }
  | { ok: false; state: "wrong"; triesLeft: number }
  | { ok: false; state: "limited" | "no_code" }
  | { ok: false; state: RiderState };

/** The seller handing an order over in person types the buyer's code on their
 *  order page, against that one order. SELLER_CODE_TRIES wrong codes in all,
 *  counted with a compare-and-set on `attempts` so parallel taps can't add
 *  more; after that the buyer's "I've received it" or the auto-release still
 *  finish the order. The caller has already checked the seller owns it. */
export async function sellerConfirm(orderId: string, typed: string): Promise<SellerConfirmResult> {
  let row: CodeRow | null;
  let order: RiderOrder | null;
  try {
    row = await loadDeliveryCode(orderId);
    order = await loadOrder(orderId);
  } catch {
    return { ok: false, state: "busy" };
  }
  if (!row || !order) return { ok: false, state: "no_code" };
  if (row.attempts >= SELLER_CODE_TRIES) return { ok: false, state: "limited" };
  if (!isCode(typed) || !sameCode(typed, row.code)) {
    const { data: counted } = await codes()
      .update({ attempts: row.attempts + 1 })
      .eq("order_id", orderId)
      .eq("attempts", row.attempts)
      .select("order_id");
    // Another tap counted first: read again rather than miscount.
    if (!counted?.length) return { ok: false, state: "busy" };
    const left = SELLER_CODE_TRIES - row.attempts - 1;
    return left > 0
      ? { ok: false, state: "wrong", triesLeft: left }
      : { ok: false, state: "limited" };
  }
  const result = await confirmDelivery(row, order);
  return result === "ok" ? { ok: true } : { ok: false, state: result };
}

/** The buyer's code was right: the order is delivered and the seller paid.
 *  The order moves first and the code is only marked used after it, so a write
 *  that fails says "busy" and the same code works again. (It was the other way
 *  round: the rider was told "done" with the code spent and nothing saved.)
 *  Two taps at once are safe: only one can move the order. */
async function confirmDelivery(row: CodeRow, order: RiderOrder): Promise<"ok" | RiderState> {
  const state = await stateOf(row, order);
  // A courier order nobody collected yet still counts once the buyer's code
  // is in hand: the buyer has it.
  if (state !== "ready" && state !== "collect") return state;
  const note = "Confirmed with the buyer's delivery code";

  if (order.status === "paid") {
    // Handed over before the seller tapped "I've sent it": exactly what that
    // button does (api.store.orders.$orderId.self-deliver), then delivered.
    const { data: sent, error } = await supabaseAdmin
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
    if (error) {
      console.error("delivery code: order not moved", order.id, error.message);
      return "busy";
    }
    // Nothing moved: a courier booking started between the check and now, or
    // another tap got here first.
    if (!sent?.length) {
      const now = await loadOrder(order.id).catch(() => null);
      if (!now) return "busy";
      if (now.status === "paid") return "not_sent";
      return now.status === "delivered" ? "done" : "busy";
    }
    await recordOrderEvent(order.id, "shipped", "Handed over in person");
  }

  if (order.status === "delivered") {
    const release = await releaseHeldPayout(order.id, note);
    if (release.state === "failed") return "busy";
    // The code proves it arrived, but the buyer's bank is looking into the
    // payment: staff settle it.
    if (release.state === "bank") return "disputed";
  } else if (!(await markDelivered(order.id, note, { deliveryConfirmed: true }))) {
    const now = await loadOrder(order.id).catch(() => null);
    if (now?.status !== "delivered") return "busy";
    // The courier's own "completed" landed in the same moment and is holding
    // the payout for the buyer, who has just confirmed it.
    await releaseHeldPayout(order.id, note);
  }

  const { error } = await codes()
    .update({ confirmed_at: new Date().toISOString() })
    .eq("order_id", row.order_id)
    .is("confirmed_at", null);
  // The order has moved, which is what counts: a code only works on an order
  // still waiting for it.
  if (error) console.error("delivery code not marked used", order.id, error.message);
  return "ok";
}

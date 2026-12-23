import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { payOutOrder } from "@/lib/payouts.server";
import { recordOrderEvent } from "@/lib/order-events.server";
import { notifyCourierCancelled, withTimeout } from "@/lib/push.server";
import { trackCheckoutOutcome } from "@/lib/checkout-analytics.server";

// How an order becomes "delivered", and with it the seller's payout. Four
// ways, the norm for a marketplace that holds the money until delivery:
//
//   1. The rider types the buyer's delivery code on oakmonte.store/rider
//      (delivery-code.server.ts): delivered and paid at once.
//   2. The buyer taps "I've received it" (api.orders.$orderId.received): the same.
//   3. Shipbubble says the courier completed it (api.shipbubble.webhook) and no
//      code confirmed it: delivered, but the payout is held REPORT_WINDOW_HOURS
//      (delivery-code.ts) for the buyer to report a problem. Then
//      releaseHeldPayouts (api.cron.release-payouts) pays it, unless they did.
//   4. Nobody said anything: AUTO_RELEASE_DAYS after it was on its way, it's
//      released (api.cron.release-payouts, daily). For a courier order "on its
//      way" means the courier collected it (markCollected), not that a label
//      was bought: a seller who books and never hands it over isn't paid. If
//      no pickup is ever reported, the money waits for one of the others.
//
// Every path goes through markDelivered, and only the call that actually
// moves shipped -> delivered pays out, so two of them racing can't pay twice;
// a held payout is paid by payOutOrder, which writes one ledger row per order.
// A courier cancelling (markCourierCancelled) takes the order back to paid,
// so nothing releases it until it is on its way again.

import { AUTO_RELEASE_DAYS, autoReleaseDue, isSelfDelivered } from "@/lib/self-delivery";
import { heldPayoutDue, REPORT_WINDOW_HOURS, reportDeadline } from "@/lib/delivery-code";
import { openDispute, SETTLEMENT_KINDS } from "@/lib/disputes";

// Defined beside the self-delivery rules so the seller's screens can say it.
export { AUTO_RELEASE_DAYS };

/** Moves one shipped order to delivered and pays the seller. False when the
 *  order wasn't "shipped" (already delivered, declined, or never shipped).
 *  `pay: false` holds the payout instead (a courier's delivery nobody
 *  confirmed): releaseHeldPayout or the cron pays it later. */
export async function markDelivered(
  orderId: string,
  note: string,
  { pay = true, deliveryConfirmed = false }: { pay?: boolean; deliveryConfirmed?: boolean } = {},
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("orders")
    .update({ status: "delivered", updated_at: new Date().toISOString() })
    .eq("id", orderId)
    .eq("status", "shipped")
    .select("id, store_id");
  if (error) {
    console.error("markDelivered failed", orderId, error);
    return false;
  }
  if (!data?.length) return false;
  await recordOrderEvent(orderId, "delivered", note);
  if (pay) await payOutOrder(orderId);
  // A timeout can release a payout without proof that the parcel arrived.
  if (deliveryConfirmed) await trackCheckoutOutcome("order_delivered", data[0]);
  return true;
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

/** Pays a delivered order whose payout was held: the buyer confirmed, the
 *  rider entered the code, or the window passed. False when it isn't
 *  delivered or was already paid. Records a "released" event when it pays. */
export async function releaseHeldPayout(orderId: string, note: string): Promise<boolean> {
  const { data: order } = await supabaseAdmin
    .from("orders")
    .select("status")
    .eq("id", orderId)
    .maybeSingle();
  if (order?.status !== "delivered" || (await sellerPaid(orderId))) return false;
  await payOutOrder(orderId);
  if (!(await sellerPaid(orderId))) return false;
  await recordOrderEvent(orderId, "released", note);
  return true;
}

export type PayoutHold = {
  /** Delivered by the courier, no code or buyer confirmation, not paid yet. */
  held: boolean;
  /** When the buyer's window to report a problem closes (held orders). */
  reportUntil: string | null;
  /** The buyer's report, if they made one: the payout waits for support. */
  dispute: { note: string | null; at: string } | null;
};

/** Where a delivered order's payout stands, for the buyer's and seller's
 *  screens. Only a courier order can be held: every other way of delivering
 *  pays at once. */
export async function loadPayoutHold(order: {
  id: string;
  status: string;
  delivery_method: string | null;
  updated_at: string;
  events: { kind: string; note: string | null; at: string }[];
}): Promise<PayoutHold> {
  const none: PayoutHold = { held: false, reportUntil: null, dispute: null };
  if (order.status !== "delivered" || isSelfDelivered(order.delivery_method)) return none;
  if (await sellerPaid(order.id)) return none;
  const deliveredAt = order.events.find((e) => e.kind === "delivered")?.at ?? order.updated_at;
  const disputed = [...order.events].reverse().find((e) => e.kind === "disputed");
  return {
    held: true,
    reportUntil: reportDeadline(deliveredAt),
    dispute: disputed ? { note: disputed.note, at: disputed.at } : null,
  };
}

/** When the current courier booking's parcel was collected: the first
 *  pickup after the latest courier cancellation, or null. A pickup before a
 *  cancel belongs to a shipment that went back to the seller, so it can't
 *  start the auto-release clock for the rebooked one. */
export function currentPickupAt(events: { kind: string; created_at: string }[]): string | null {
  let cancelledAt = "";
  for (const e of events) {
    if (e.kind === "courier_cancelled" && e.created_at > cancelledAt) cancelledAt = e.created_at;
  }
  let first: string | null = null;
  for (const e of events) {
    if (e.kind !== "picked_up" || e.created_at <= cancelledAt) continue;
    if (!first || e.created_at < first) first = e.created_at;
  }
  return first;
}

/** True when the current booking already has its pickup recorded. */
export async function collectedSinceCancel(orderId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("order_events")
    .select("kind, created_at")
    .eq("order_id", orderId)
    .in("kind", ["picked_up", "courier_cancelled"]);
  return currentPickupAt(data ?? []) !== null;
}

/** The courier has collected the parcel (Shipbubble picked_up, or in_transit
 *  if that one never came). Recorded once per order; the first one starts the
 *  auto-release clock. */
export async function markCollected(shipbubbleOrderId: string): Promise<void> {
  const { data: orders } = await supabaseAdmin
    .from("orders")
    .select("id")
    .eq("shipbubble_order_id", shipbubbleOrderId)
    .eq("status", "shipped");
  for (const { id } of orders ?? []) {
    if (await collectedSinceCancel(id)) continue;
    await recordOrderEvent(id, "picked_up", `Collected by the courier (${shipbubbleOrderId})`);
  }
}

/** The courier's shipment was cancelled. The money stays held: the order goes
 *  back to paid with the booking cleared, so the seller can book again,
 *  deliver it themselves, or decline it (which refunds the buyer). Nothing
 *  releases a paid order. */
export async function markCourierCancelled(shipbubbleOrderId: string): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("orders")
    .update({
      status: "paid",
      shipbubble_order_id: null,
      tracking_url: null,
      updated_at: new Date().toISOString(),
    })
    .eq("shipbubble_order_id", shipbubbleOrderId)
    .eq("status", "shipped")
    .select("id");
  if (error) {
    console.error("markCourierCancelled failed", shipbubbleOrderId, error);
    return;
  }
  for (const { id } of data ?? []) {
    // The parcel is back with the seller: the next rider collects afresh.
    const { error: resetErr } = await (supabaseAdmin as unknown as SupabaseClient)
      .from("order_delivery_codes")
      .update({ collected_at: null, pickup_attempts: 0 })
      .eq("order_id", id);
    if (resetErr) console.error("markCourierCancelled: pickup reset failed", id, resetErr);
    await recordOrderEvent(id, "courier_cancelled", `Shipbubble ${shipbubbleOrderId} cancelled`);
    await withTimeout(notifyCourierCancelled(id));
  }
}

/** Releases every quiet "shipped" order that autoReleaseDue says is due. An
 *  order's updated_at only moves on a status change, so it marks when it
 *  shipped; a courier order also needs its pickup that long ago. Returns how
 *  many were released. */
export async function releaseOverdueOrders(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - AUTO_RELEASE_DAYS * 24 * 60 * 60 * 1000);
  const { data, error } = await supabaseAdmin
    .from("orders")
    .select("id, delivery_method, updated_at")
    .eq("status", "shipped")
    .lt("updated_at", cutoff.toISOString())
    // Newest first: a courier order still waiting on a pickup stays in this
    // list for good, and mustn't crowd out ones that are due.
    .order("updated_at", { ascending: false })
    .limit(500);
  if (error) {
    console.error("releaseOverdueOrders: lookup failed", error);
    return 0;
  }
  const orders = data ?? [];
  const courierIds = orders.filter((o) => !isSelfDelivered(o.delivery_method)).map((o) => o.id);
  const collectedAt = new Map<string, string>();
  if (courierIds.length > 0) {
    const { data: events, error: eventsErr } = await supabaseAdmin
      .from("order_events")
      .select("order_id, kind, created_at")
      .in("order_id", courierIds)
      .in("kind", ["picked_up", "courier_cancelled"]);
    if (eventsErr) {
      // Without pickups nothing courier-delivered can be judged; skip them
      // this run rather than guess.
      console.error("releaseOverdueOrders: pickup lookup failed", eventsErr);
    }
    const byOrder = new Map<string, { kind: string; created_at: string }[]>();
    for (const e of events ?? []) {
      const list = byOrder.get(e.order_id) ?? [];
      list.push(e);
      byOrder.set(e.order_id, list);
    }
    for (const [orderId, list] of byOrder) {
      const at = currentPickupAt(list);
      if (at) collectedAt.set(orderId, at);
    }
  }

  // An order the buyer reported while it was on its way -- seller-delivered,
  // or a courier parcel that was collected and never arrived -- waits for
  // Oakmonte (the disputes desk), never the clock.
  const selfIds = orders.map((o) => o.id);
  const disputedIds = new Set<string>();
  if (selfIds.length > 0) {
    const { data: evs, error: evErr } = await supabaseAdmin
      .from("order_events")
      .select("order_id, kind, note, created_at")
      .in("order_id", selfIds)
      .in("kind", ["disputed", ...SETTLEMENT_KINDS]);
    if (evErr) {
      // Can't tell which are reported: release none of them this run.
      console.error("releaseOverdueOrders: report lookup failed", evErr);
      for (const id of selfIds) disputedIds.add(id);
    }
    const byOrder = new Map<string, { kind: string; note: string | null; at: string }[]>();
    for (const e of evs ?? []) {
      const list = byOrder.get(e.order_id) ?? [];
      list.push({ kind: e.kind, note: e.note, at: e.created_at });
      byOrder.set(e.order_id, list);
    }
    for (const [id, list] of byOrder) if (openDispute(list)) disputedIds.add(id);
  }

  let released = 0;
  for (const o of orders) {
    if (disputedIds.has(o.id)) continue;
    const selfDelivered = isSelfDelivered(o.delivery_method);
    const due = autoReleaseDue(
      { selfDelivered, shippedAt: o.updated_at, collectedAt: collectedAt.get(o.id) ?? null },
      now,
    );
    if (!due) {
      if (!selfDelivered && !collectedAt.has(o.id)) {
        console.warn("auto-release held: the courier hasn't reported collecting it", o.id);
      }
      continue;
    }
    const note = selfDelivered
      ? `Released automatically ${AUTO_RELEASE_DAYS} days after it was sent`
      : `Released automatically ${AUTO_RELEASE_DAYS} days after the courier collected it`;
    if (await markDelivered(o.id, note)) released++;
  }
  return released;
}

/** Pays every courier-delivered order whose report window has passed with no
 *  problem reported (heldPayoutDue). An order's updated_at last moved when it
 *  was delivered. Looks back two weeks: the cron runs daily, and anything
 *  older that's still unpaid was disputed or needs a person anyway. Returns
 *  how many were paid. */
export async function releaseHeldPayouts(now = new Date()): Promise<number> {
  const hour = 60 * 60 * 1000;
  const { data, error } = await supabaseAdmin
    .from("orders")
    .select("id, delivery_method, updated_at")
    .eq("status", "delivered")
    .lt("updated_at", new Date(now.getTime() - REPORT_WINDOW_HOURS * hour).toISOString())
    .gt("updated_at", new Date(now.getTime() - 14 * 24 * hour).toISOString())
    .order("updated_at", { ascending: false })
    .limit(500);
  if (error) {
    console.error("releaseHeldPayouts: lookup failed", error);
    return 0;
  }
  const orders = (data ?? []).filter((o) => !isSelfDelivered(o.delivery_method));
  if (orders.length === 0) return 0;
  const ids = orders.map((o) => o.id);
  const [{ data: paid, error: paidErr }, { data: events, error: eventsErr }] = await Promise.all([
    supabaseAdmin.from("payout_ledger").select("order_id").in("order_id", ids).eq("kind", "seller"),
    supabaseAdmin
      .from("order_events")
      .select("order_id, kind, created_at")
      .in("order_id", ids)
      .in("kind", ["delivered", "disputed"]),
  ]);
  if (paidErr || eventsErr) {
    // Without both, a disputed or already-paid order can't be told apart.
    console.error("releaseHeldPayouts: lookup failed", paidErr ?? eventsErr);
    return 0;
  }
  const paidIds = new Set((paid ?? []).map((p) => p.order_id));
  const disputed = new Set(
    (events ?? []).filter((e) => e.kind === "disputed").map((e) => e.order_id),
  );
  const deliveredAt = new Map<string, string>();
  for (const e of events ?? []) {
    if (e.kind === "delivered") deliveredAt.set(e.order_id, e.created_at);
  }

  let released = 0;
  for (const o of orders) {
    if (paidIds.has(o.id)) continue;
    const due = heldPayoutDue(
      { deliveredAt: deliveredAt.get(o.id) ?? o.updated_at, disputed: disputed.has(o.id) },
      now,
    );
    if (!due) continue;
    // Read again just before paying: a report that started before the window
    // closed may have landed after the snapshot above.
    const { data: late, error: lateErr } = await supabaseAdmin
      .from("order_events")
      .select("id")
      .eq("order_id", o.id)
      .eq("kind", "disputed")
      .limit(1);
    if (lateErr || late?.length) continue;
    const note = `Paid ${REPORT_WINDOW_HOURS} hours after the courier delivered it`;
    if (await releaseHeldPayout(o.id, note)) released++;
  }
  return released;
}

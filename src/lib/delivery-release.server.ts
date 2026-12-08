import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { payOutOrder } from "@/lib/payouts.server";
import { recordOrderEvent } from "@/lib/order-events.server";
import { notifyCourierCancelled, withTimeout } from "@/lib/push.server";

// How an order becomes "delivered", and with it the seller's payout. Three
// ways, the norm for a marketplace that holds the money until delivery:
//
//   1. Shipbubble says the courier completed it (api.shipbubble.webhook).
//   2. The buyer taps "I've received it" (api.orders.$orderId.received).
//   3. Nobody said anything: AUTO_RELEASE_DAYS after it was on its way, it's
//      released (api.cron.release-payouts, daily). For a courier order "on its
//      way" means the courier collected it (markCollected), not that a label
//      was bought: a seller who books and never hands it over isn't paid. If
//      no pickup is ever reported, the money waits for the courier's delivery
//      or the buyer's "I've received it".
//
// Every path goes through markDelivered, and only the call that actually
// moves shipped -> delivered pays out, so two of them racing can't pay twice.
// A courier cancelling (markCourierCancelled) takes the order back to paid,
// so nothing releases it until it is on its way again.

import { AUTO_RELEASE_DAYS, autoReleaseDue, isSelfDelivered } from "@/lib/self-delivery";

// Defined beside the self-delivery rules so the seller's screens can say it.
export { AUTO_RELEASE_DAYS };

/** Moves one shipped order to delivered and pays the seller. False when the
 *  order wasn't "shipped" (already delivered, declined, or never shipped). */
export async function markDelivered(orderId: string, note: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("orders")
    .update({ status: "delivered", updated_at: new Date().toISOString() })
    .eq("id", orderId)
    .eq("status", "shipped")
    .select("id");
  if (error) {
    console.error("markDelivered failed", orderId, error);
    return false;
  }
  if (!data?.length) return false;
  await recordOrderEvent(orderId, "delivered", note);
  await payOutOrder(orderId);
  return true;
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
    const { data: seen } = await supabaseAdmin
      .from("order_events")
      .select("id")
      .eq("order_id", id)
      .eq("kind", "picked_up")
      .limit(1);
    if (seen?.length) continue;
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
      .select("order_id, created_at")
      .in("order_id", courierIds)
      .eq("kind", "picked_up");
    if (eventsErr) {
      // Without pickups nothing courier-delivered can be judged; skip them
      // this run rather than guess.
      console.error("releaseOverdueOrders: pickup lookup failed", eventsErr);
    }
    for (const e of events ?? []) {
      const first = collectedAt.get(e.order_id);
      if (!first || e.created_at < first) collectedAt.set(e.order_id, e.created_at);
    }
  }

  let released = 0;
  for (const o of orders) {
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

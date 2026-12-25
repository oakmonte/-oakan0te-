import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { payOutOrder, reportOpen } from "@/lib/payouts.server";
import { proveOrderPaid } from "@/lib/payment-proof.server";
import { recordOrderEvent } from "@/lib/order-events.server";
import { notifyCourierCancelled, withTimeout } from "@/lib/push.server";
import { emailSeller, tellBuyer } from "@/lib/notices.server";
import { trackCheckoutOutcome } from "@/lib/checkout-analytics.server";

// How an order becomes "delivered", and with it the seller's payout:
//
//   1. The rider types the buyer's delivery code on oakmonte.store/rider, or
//      the seller does on their order page (delivery-code.server.ts):
//      delivered and paid at once.
//   2. The buyer taps "I've received it" (api.orders.$orderId.received): the same.
//   3. Shipbubble says the courier completed it (api.shipbubble.webhook) and no
//      code confirmed it: delivered, but the payout is held REPORT_WINDOW_HOURS
//      (delivery-code.ts) for the buyer to report a problem. Then
//      payDueDeliveries (api.cron.release-payouts) pays it, unless they did.
//   4. Nobody said anything: AUTO_RELEASE_DAYS after the courier itself
//      reported collecting it (markCollected), it's released
//      (releaseOverdueOrders, daily). Nothing the seller can do starts that
//      clock: not booking a label, not "It's on its way", not typing their own
//      pickup PIN on the rider page.
//   5. Everything else that nobody confirmed within a week -- the seller
//      carried it, or no courier ever reported a pickup -- goes to staff
//      (loadUnconfirmed, disputes.server.ts), who pay the seller or refund the
//      buyer.
//
// Every path goes through markDelivered, and only the call that actually
// moves shipped -> delivered pays out, so two of them racing can't pay twice;
// payOutOrder writes one ledger row per order whoever calls it. A "released"
// event records that somebody settled the order in the seller's favour. A
// delivered order with that event (or past its window) and no ledger row is a
// payout that got lost, and the daily cron tries it again.
// A courier cancelling (markCourierCancelled) takes the order back to paid,
// so nothing releases it until it is on its way again.

import {
  askBuyerDue,
  AUTO_RELEASE_DAYS,
  autoReleaseDue,
  isSelfDelivered,
  needsHandCheck,
  type SentOrder,
} from "@/lib/self-delivery";
import { deliveredPayoutDue, REPORT_WINDOW_HOURS, reportDeadline } from "@/lib/delivery-code";
import { openBankDispute, openDispute } from "@/lib/disputes";

// Defined beside the self-delivery rules so the seller's screens can say it.
export { AUTO_RELEASE_DAYS };

type Event = { kind: string; note: string | null; at: string };

/** True while the buyer's bank is looking into the payment -- and when that
 *  can't be read, since paying then can't be taken back. */
async function bankHolds(orderId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("order_events")
    .select("kind, note, created_at")
    .eq("order_id", orderId);
  if (error) return true;
  return openBankDispute(
    (data ?? []).map((e) => ({ kind: e.kind, note: e.note, at: e.created_at })),
  );
}

/** Pays a delivered order. When a person settled it, that is recorded first,
 *  so a payout that then fails is retried rather than forgotten; when nobody
 *  did (`unlessReported`), only once it's paid. */
async function pay(orderId: string, note: string, unlessReported: boolean): Promise<Release> {
  const decided = !unlessReported && (await recordOrderEvent(orderId, "released", note));
  const result = await payOutOrder(orderId, { unlessReported });
  if (result.started) {
    if (!decided) await recordOrderEvent(orderId, "released", note);
    return { state: "paid" };
  }
  return { state: decided ? "queued" : "failed", why: result.why };
}

export type Release =
  /** The seller's payout is written down, by this call or an earlier one. */
  | { state: "paid" }
  /** Settled, but the payout couldn't be made yet: the daily cron tries again. */
  | { state: "queued"; why: string }
  | { state: "failed"; why: string }
  /** The buyer's bank is looking into the payment: only staff can release it. */
  | { state: "bank" };

/** Moves one shipped order to delivered and pays the seller. False when the
 *  order wasn't "shipped" (already delivered, declined, or never shipped), or
 *  the write failed: nothing changed.
 *  `pay: false` holds the payout instead (a courier's delivery nobody
 *  confirmed): releaseHeldPayout or the cron pays it later.
 *  `unlessReported`: nobody confirmed this one, so a report stops the payout.
 *  `staff`: an admin decided, which even a bank dispute doesn't hold. */
export async function markDelivered(
  orderId: string,
  note: string,
  opts: {
    pay?: boolean;
    deliveryConfirmed?: boolean;
    unlessReported?: boolean;
    staff?: boolean;
  } = {},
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
  if (opts.pay !== false && (opts.staff || !(await bankHolds(orderId)))) {
    await pay(orderId, note, !!opts.unlessReported);
  }
  // A timeout can release a payout without proof that the parcel arrived.
  if (opts.deliveryConfirmed) await trackCheckoutOutcome("order_delivered", data[0]);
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
 *  rider entered the code, or staff released it. */
export async function releaseHeldPayout(
  orderId: string,
  note: string,
  { staff = false }: { staff?: boolean } = {},
): Promise<Release> {
  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select("status")
    .eq("id", orderId)
    .maybeSingle();
  if (error) return { state: "failed", why: "Couldn't read the order. Try again." };
  if (order?.status !== "delivered") {
    return { state: "failed", why: `The order is ${order?.status ?? "gone"}, not delivered.` };
  }
  if (await sellerPaid(orderId)) return { state: "paid" };
  if (!staff && (await bankHolds(orderId))) return { state: "bank" };
  return pay(orderId, note, false);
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
 *  screens. Held means a courier's delivery nobody has confirmed yet, or any
 *  order with a report open on it. */
export async function loadPayoutHold(order: {
  id: string;
  status: string;
  delivery_method: string | null;
  updated_at: string;
  events: { kind: string; note: string | null; at: string }[];
}): Promise<PayoutHold> {
  const none: PayoutHold = { held: false, reportUntil: null, dispute: null };
  if (order.status !== "delivered") return none;
  const report = openDispute(order.events);
  // Settled, or delivered by the seller, which only a confirmation does.
  const settled =
    isSelfDelivered(order.delivery_method) || order.events.some((e) => e.kind === "released");
  if (settled && !report) return none;
  if (await sellerPaid(order.id)) return none;
  if (settled) return { held: true, reportUntil: null, dispute: report };
  const deliveredAt = order.events.find((e) => e.kind === "delivered")?.at ?? order.updated_at;
  return { held: true, reportUntil: reportDeadline(deliveredAt), dispute: report };
}

/** Starts the note of a pickup recorded from the rider page. Until 2026-12-24
 *  that wrote the same event as the courier's own report, so a seller typing
 *  their own PIN started the clock that pays them. Those never count. */
const PIN_PICKUP = "Collected by the rider";

/** When the current courier booking's parcel was collected, by the courier's
 *  own report: the first pickup after the latest courier cancellation, or
 *  null. A pickup before a cancel belongs to a shipment that went back to the
 *  seller, so it can't start the auto-release clock for the rebooked one. */
export function currentPickupAt(
  events: { kind: string; note?: string | null; created_at: string }[],
): string | null {
  let cancelledAt = "";
  for (const e of events) {
    if (e.kind === "courier_cancelled" && e.created_at > cancelledAt) cancelledAt = e.created_at;
  }
  let first: string | null = null;
  for (const e of events) {
    if (e.kind !== "picked_up" || e.created_at <= cancelledAt) continue;
    if (e.note?.startsWith(PIN_PICKUP)) continue;
    if (!first || e.created_at < first) first = e.created_at;
  }
  return first;
}

/** True when the current booking already has its pickup recorded. */
async function collectedSinceCancel(orderId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("order_events")
    .select("kind, note, created_at")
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
    await Promise.all([
      withTimeout(notifyCourierCancelled(id)),
      withTimeout(emailSeller(id, { kind: "courier_cancelled" }), 3000),
    ]);
  }
}

/* ---------- orders nobody has confirmed ---------- */

// Ids go into the query's address, so each read is kept to this many.
const PAGE = 100;
const MAX_PAGES = 50;

async function eventsFor(ids: string[]): Promise<Map<string, Event[]>> {
  const { data, error } = await supabaseAdmin
    .from("order_events")
    .select("order_id, kind, note, created_at")
    .in("order_id", ids);
  if (error) throw new Error(`order events: ${error.message}`);
  const out = new Map<string, Event[]>();
  for (const e of data ?? []) {
    const list = out.get(e.order_id) ?? [];
    list.push({ kind: e.kind, note: e.note, at: e.created_at });
    out.set(e.order_id, list);
  }
  return out;
}

export type SentRow = SentOrder & {
  id: string;
  storeId: string | null;
  buyerId: string | null;
  /** The buyer or their bank reported it: the reports list has it instead. */
  reported: boolean;
};

/** Every order on its way, with who carries it and since when. Throws rather
 *  than guess: a report or a pickup it couldn't read would pay the wrong side. */
export async function loadSentOrders(): Promise<SentRow[]> {
  const out: SentRow[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data: orders, error } = await supabaseAdmin
      .from("orders")
      .select("id, store_id, buyer_id, delivery_method, updated_at")
      .eq("status", "shipped")
      // An order's updated_at only moves on a status change: when it was sent.
      .order("updated_at", { ascending: true })
      .order("id", { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new Error(`sent orders: ${error.message}`);
    if (!orders?.length) break;
    const ids = orders.map((o) => o.id);
    const [events, handPieces] = await Promise.all([
      eventsFor(ids),
      supabaseAdmin
        .from("order_items")
        .select("order_id")
        .in("order_id", ids)
        .eq("self_delivered", true),
    ]);
    if (handPieces.error) throw new Error(`sent orders: ${handPieces.error.message}`);
    const mixed = new Set((handPieces.data ?? []).map((i) => i.order_id));
    for (const o of orders) {
      const evs = events.get(o.id) ?? [];
      out.push({
        id: o.id,
        storeId: o.store_id,
        buyerId: o.buyer_id,
        sellerCarries: isSelfDelivered(o.delivery_method) || mixed.has(o.id),
        sentAt: o.updated_at,
        collectedAt: currentPickupAt(
          evs.map((e) => ({ kind: e.kind, note: e.note, created_at: e.at })),
        ),
        reported: openDispute(evs) !== null,
      });
    }
    if (orders.length < PAGE) break;
  }
  return out;
}

/** The daily run over orders on their way: releases the ones autoReleaseDue
 *  says are due, and asks the buyers of the others whether theirs arrived. */
export async function releaseOverdueOrders(
  now = new Date(),
): Promise<{ released: number; asked: number }> {
  let released = 0;
  let asked = 0;
  let orders: SentRow[];
  try {
    orders = await loadSentOrders();
  } catch (err) {
    console.error("releaseOverdueOrders: lookup failed", err);
    return { released, asked };
  }
  for (const o of orders) {
    if (o.reported) continue;
    if (askBuyerDue(o, now)) {
      await withTimeout(tellBuyer(o.id, o.sellerCarries ? "ask" : "ask_courier"), 4000);
      asked++;
    }
    if (!autoReleaseDue(o, now)) continue;
    // Before anything moves: a test order in the shared database, or money
    // the buyer's bank took back, stays as it is for staff to look at.
    const proof = await proveOrderPaid(o.id);
    if (proof.state !== "ok") {
      console.error("auto-release held", o.id, proof.why);
      continue;
    }
    // Read again just before: a report may have landed since the list was made.
    if ((await reportOpen(o.id)) !== false) continue;
    const note = `Released automatically ${AUTO_RELEASE_DAYS} days after the courier collected it`;
    if (await markDelivered(o.id, note, { unlessReported: true })) released++;
  }
  return { released, asked };
}

/** Sent orders that only staff can settle (needsHandCheck). */
export async function loadHandChecks(now = new Date()): Promise<SentRow[]> {
  return (await loadSentOrders()).filter((o) => !o.reported && needsHandCheck(o, now));
}

/** Whether one order is on that list. */
export async function needsHand(orderId: string, now = new Date()): Promise<boolean> {
  return (await loadHandChecks(now)).some((o) => o.id === orderId);
}

/* ---------- delivered, and the seller not paid ---------- */

export type UnpaidDelivery = {
  id: string;
  storeId: string | null;
  deliveredAt: string;
  /** Someone settled it, so the payout was lost rather than held. */
  decided: boolean;
};

/** Delivered orders whose seller should have a payout by now and has none:
 *  held ones whose window passed, and payouts lost to a failed write or a
 *  server that stopped half-way. Newest first, as far back as PAGE * MAX_PAGES. */
export async function loadUnpaidDeliveries(now = new Date()): Promise<UnpaidDelivery[]> {
  const out: UnpaidDelivery[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data: orders, error } = await supabaseAdmin
      .from("orders")
      .select("id, store_id, delivery_method, updated_at")
      .eq("status", "delivered")
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new Error(`unpaid deliveries: ${error.message}`);
    if (!orders?.length) break;
    const { data: paid, error: paidErr } = await supabaseAdmin
      .from("payout_ledger")
      .select("order_id")
      .in(
        "order_id",
        orders.map((o) => o.id),
      )
      .eq("kind", "seller");
    if (paidErr) throw new Error(`unpaid deliveries: ${paidErr.message}`);
    const paidIds = new Set((paid ?? []).map((p) => p.order_id));
    const unpaid = orders.filter((o) => !paidIds.has(o.id));
    if (unpaid.length > 0) {
      const events = await eventsFor(unpaid.map((o) => o.id));
      for (const o of unpaid) {
        const evs = events.get(o.id) ?? [];
        // The buyer already has their money back (somebody refunded it in
        // Paystack): there's nothing to pay the seller with.
        const refund = evs
          .filter((e) => e.kind === "refund_started" || e.kind === "refund_manual")
          .sort((a, b) => a.at.localeCompare(b.at))
          .pop();
        if (refund?.kind === "refund_started") continue;
        const deliveredAt = evs.find((e) => e.kind === "delivered")?.at ?? o.updated_at;
        // A seller-delivered order only ever becomes delivered because someone
        // confirmed it, so it counts even if that event wasn't saved.
        const decided =
          evs.some((e) => e.kind === "released") || isSelfDelivered(o.delivery_method);
        if (deliveredPayoutDue({ decided, openReport: !!openDispute(evs), deliveredAt }, now)) {
          out.push({ id: o.id, storeId: o.store_id, deliveredAt, decided });
        }
      }
    }
    if (orders.length < PAGE) break;
  }
  return out;
}

/** Pays every order loadUnpaidDeliveries finds. Returns how many. */
export async function payDueDeliveries(now = new Date()): Promise<number> {
  let due: UnpaidDelivery[];
  try {
    due = await loadUnpaidDeliveries(now);
  } catch (err) {
    console.error("payDueDeliveries: lookup failed", err);
    return 0;
  }
  let paid = 0;
  for (const o of due) {
    const result = await payOutOrder(o.id, { unlessReported: true });
    if (!result.started) continue;
    paid++;
    if (!o.decided) {
      await recordOrderEvent(
        o.id,
        "released",
        `Paid ${REPORT_WINDOW_HOURS} hours after the courier delivered it`,
      );
    }
  }
  return paid;
}

/** Staff paying one of those by hand, once whatever stopped it is fixed. */
export async function payUnpaidDelivery(
  orderId: string,
): Promise<{ ok: true } | { ok: false; status: 409; error: string }> {
  const due = (await loadUnpaidDeliveries()).some((o) => o.id === orderId);
  if (!due) {
    return { ok: false, status: 409, error: "This order isn't waiting for a payout. Refresh." };
  }
  const result = await payOutOrder(orderId, { unlessReported: true });
  return result.started ? { ok: true } : { ok: false, status: 409, error: result.why };
}

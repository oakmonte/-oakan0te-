import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { pickOrderPayment } from "@/lib/order-status";
import { isTopUpReference } from "@/lib/self-delivery";

// The order timeline's event log (order_events, migration
// 20261008126000_orders.sql, applied 2026-12-08). Written and read only here,
// with the service role.
//
// Every call below degrades instead of failing the action it rides along with:
// a decline or a courier booking must never fail because its log line couldn't
// be written. The timeline falls back to the order's own timestamps (see
// buildTimeline), which is also all that orders from before 2026-12-08 have.

export type OrderEventKind =
  | "shipped"
  /** The courier collected it (Shipbubble picked_up / in_transit): starts a
   *  courier order's auto-release clock (autoReleaseDue). */
  | "picked_up"
  /** The courier's shipment was cancelled; the order went back to paid. */
  | "courier_cancelled"
  | "delivered"
  /** The buyer reported a problem in the window after a courier delivery
   *  (delivery-code.ts); the held payout waits for Oakmonte support. */
  | "disputed"
  /** A held payout was paid: code, buyer confirmation, or the window passed. */
  | "released"
  | "declined"
  | "cancelled"
  | "refund_started"
  | "refund_manual"
  /** A paid order unsent for 7 days: the buyer asked Oakmonte for their money
   *  back (unsent-orders.ts). Refunds nothing by itself. */
  | "refund_requested"
  /** Staff gave the seller of an unsent order more time; the clock restarts. */
  | "extended";

export type OrderEvent = { kind: OrderEventKind; note: string | null; at: string };

/** Never throws. True when the row was written, for the one caller whose
 *  event is the action itself (a buyer's problem report holds the payout). */
export async function recordOrderEvent(
  orderId: string,
  kind: OrderEventKind,
  note: string | null = null,
): Promise<boolean> {
  try {
    const { error } = await supabaseAdmin.from("order_events").insert({
      order_id: orderId,
      kind,
      note: note ? note.slice(0, 1000) : null,
    });
    if (error) console.error("order event not recorded", orderId, kind, error.message);
    return !error;
  } catch (err) {
    console.error("order event not recorded", orderId, kind, err);
    return false;
  }
}

export async function listOrderEvents(orderId: string): Promise<OrderEvent[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("order_events")
      .select("kind, note, created_at")
      .eq("order_id", orderId)
      .order("created_at", { ascending: true });
    if (error) return [];
    // kind is checked in the database against OrderEventKind's values.
    return (data ?? []).map((e) => ({
      kind: e.kind as OrderEventKind,
      note: e.note,
      at: e.created_at,
    }));
  } catch {
    return [];
  }
}

/** The payment behind one order (see pickOrderPayment for which one). */
export async function loadOrderPayment(orderId: string) {
  const { data } = await supabaseAdmin
    .from("order_payments")
    .select("id, method, status, reference, amount_kobo, confirmed_at, created_at")
    .eq("order_id", orderId)
    .order("created_at", { ascending: false });
  // A delivery top-up (self-delivery.ts) is extra money on top, never the
  // payment that made the order paid.
  return pickOrderPayment((data ?? []).filter((p) => !isTopUpReference(p.reference)));
}

/** The same choice for many orders at once, for the list screens: order id ->
 *  that payment's status. Orders with no payment row are simply absent. */
export async function loadPaymentStatuses(orderIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (orderIds.length === 0) return out;
  const { data } = await supabaseAdmin
    .from("order_payments")
    .select("order_id, status, reference, created_at")
    .in("order_id", orderIds)
    .order("created_at", { ascending: false });
  const byOrder = new Map<string, { status: string }[]>();
  for (const p of (data ?? []).filter((p) => !isTopUpReference(p.reference)))
    byOrder.set(p.order_id, [...(byOrder.get(p.order_id) ?? []), p]);
  for (const [orderId, rows] of byOrder) {
    const picked = pickOrderPayment(rows);
    if (picked) out.set(orderId, picked.status);
  }
  return out;
}

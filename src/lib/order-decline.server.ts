import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { recordOrderEvent } from "@/lib/order-events.server";
import { tellBuyer } from "@/lib/notices.server";
import { withTimeout } from "@/lib/push.server";
import { refundOrderPayment, type RefundOutcome } from "@/lib/refunds.server";
import { changeStock } from "@/lib/stock.server";

// A seller turning down a paid order: close it, put the units back, return the
// money. The caller has already resolved storeId from the session.

export type DeclineResult =
  | { ok: true; refund: RefundOutcome }
  | { ok: false; status: 404 | 409 | 500; error: string };

export async function declineOrder(input: {
  orderId: string;
  storeId: string;
  reason: string;
}): Promise<DeclineResult> {
  const { orderId, storeId, reason } = input;

  const { data: order, error: readErr } = await supabaseAdmin
    .from("orders")
    .select("id, status, shipbubble_order_id")
    .eq("id", orderId)
    .eq("store_id", storeId)
    .maybeSingle();
  if (readErr) {
    console.error("decline: order read failed", readErr);
    return { ok: false, status: 500, error: "Couldn't decline the order. Try again." };
  }
  // Someone else's order looks exactly like one that doesn't exist.
  if (!order) return { ok: false, status: 404, error: "Not found" };
  if (order.status !== "paid" || order.shipbubble_order_id) {
    return {
      ok: false,
      status: 409,
      error: "This order can't be declined any more. It has already shipped or closed.",
    };
  }

  // Claim the order first, conditionally, so a decline and a courier booking
  // racing each other can't both win: whichever write lands second matches no
  // row. Everything after this runs exactly once per order.
  const { data: claimed, error: claimErr } = await supabaseAdmin
    .from("orders")
    .update({ status: "declined", decline_reason: reason, updated_at: new Date().toISOString() })
    .eq("id", orderId)
    .eq("store_id", storeId)
    .eq("status", "paid")
    .is("shipbubble_order_id", null)
    .select("id");
  if (claimErr) {
    console.error("decline: claim failed", claimErr);
    return { ok: false, status: 500, error: "Couldn't decline the order. Try again." };
  }
  if (!claimed?.length) {
    return {
      ok: false,
      status: 409,
      error: "This order can't be declined any more. It has already shipped or closed.",
    };
  }

  await recordOrderEvent(orderId, "declined", reason);
  // Stock before money: a lost restock is invisible, whereas an unsent refund
  // still shows as owed on both order pages (refundStateFor).
  await restockOrderItems(orderId);
  const refund = await refundOrderPayment(orderId);
  await withTimeout(tellBuyer(orderId, "closed"), 3000);
  return { ok: true, refund };
}

/** Puts a declined order's units back on the shelf -- the mirror of the stock
 *  settlePaystackPayment took out when the order was paid (both through
 *  changeStock, so neither loses the other's update). */
async function restockOrderItems(orderId: string) {
  const { data: items } = await supabaseAdmin
    .from("order_items")
    .select("variant_id, quantity")
    .eq("order_id", orderId);
  for (const it of items ?? []) {
    if (!it.variant_id) continue;
    const change = await changeStock(it.variant_id, it.quantity);
    if (change.tracked && "failed" in change) {
      console.error("decline: restock failed", orderId, it.variant_id);
    }
  }
}

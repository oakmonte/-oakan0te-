import { markOfferUsed } from "@/lib/offers.server";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { applyTopUpPayment } from "@/lib/delivery-topup.server";
import { isTopUpReference } from "@/lib/self-delivery";
import { emailSeller, tellBuyer } from "@/lib/notices.server";
import { notifyNewOrder, notifyOversold, withTimeout } from "@/lib/push.server";
import { changeStock } from "@/lib/stock.server";
import { checkPayment } from "@/lib/payment-check";
import { recordOrderEvent } from "@/lib/order-events.server";
import { refundOrderPayment } from "@/lib/refunds.server";
import { trackCheckoutOutcome } from "@/lib/checkout-analytics.server";

// Settles an order from a confirmed Paystack payment. Called from the signed
// webhook and from the return-page verify; both can fire for one payment, so
// it must be idempotent: the second caller finds the payment already confirmed
// and does nothing.
export async function settlePaystackPayment(input: {
  reference: string;
  amountKobo: number;
  currency: string;
  /** Paystack's requested_amount: the order total, without a passed-on fee. */
  requestedKobo?: number | null;
  /** "live" or "test". */
  domain?: string | null;
}): Promise<"settled" | "already" | "mismatch" | "unknown"> {
  const { data: payment } = await supabaseAdmin
    .from("order_payments")
    .select("id, order_id, amount_kobo, status, reference")
    .eq("method", "paystack")
    .eq("reference", input.reference)
    .maybeSingle();
  if (!payment) return "unknown";
  if (payment.status === "confirmed") {
    // Confirmed, but the order may not have moved: a crash or a failed write
    // between the two steps. Finishing it here is safe -- the order update
    // below is its own claim, so stock and the seller's alert still happen
    // once.
    if (isTopUpReference(payment.reference)) return "already";
    return (await finishPaidOrder(payment.order_id)) === "settled" ? "settled" : "already";
  }

  // The amount Paystack actually took must match what we asked for; anything
  // else is flagged, never silently accepted as a paid order.
  const verdict = checkPayment(input, payment.amount_kobo, process.env.PAYSTACK_SECRET_KEY ?? "");
  if (verdict === "wrong_mode") {
    // A test payment against the live key (or the reverse): not ours to
    // settle, and the row is left as it was.
    console.error("paystack payment in the wrong mode", input, payment.id);
    return "mismatch";
  }
  if (verdict === "mismatch") {
    console.error("paystack amount mismatch", input, payment);
    await supabaseAdmin.from("order_payments").update({ status: "failed" }).eq("id", payment.id);
    await recordOrderEvent(
      payment.order_id,
      "refund_manual",
      `Paystack took ${input.amountKobo} kobo ${input.currency}, order asked ${payment.amount_kobo}; not marked paid. Check and refund in Paystack.`,
    );
    return "mismatch";
  }

  // Claim the payment first (only while still pending) so a concurrent second
  // delivery loses the race instead of double-settling.
  const { data: claimed, error: claimErr } = await supabaseAdmin
    .from("order_payments")
    .update({ status: "confirmed", confirmed_at: new Date().toISOString() })
    .eq("id", payment.id)
    .eq("status", "pending")
    .select("id");
  if (claimErr) throw new Error(`payment claim failed: ${claimErr.message}`);
  if (!claimed?.length) return "already";

  // Extra delivery money a self-delivering seller asked for after checkout:
  // the order is already paid and its stock already taken.
  if (isTopUpReference(payment.reference)) {
    await applyTopUpPayment({ ...payment, reference: payment.reference ?? input.reference });
    return "settled";
  }

  const finished = await finishPaidOrder(payment.order_id);
  if (finished === "closed") {
    // Paid for an order that was cancelled while the buyer was on Paystack's
    // page (a store deleted, say). Nothing will ship: the money goes back.
    console.error("payment for a closed order; refunding", payment.order_id);
    await refundOrderPayment(payment.order_id);
    await withTimeout(tellBuyer(payment.order_id, "closed"), 3000);
  }
  return "settled";
}

/** Moves a paid order on, takes its stock and tells the seller. The status
 *  update is the claim: only the caller that moves it from awaiting_payment
 *  does the rest, so a repeat (webhook + return page, or a repair) is a no-op.
 *  Throws if the update itself fails, so Paystack's webhook retries. */
async function finishPaidOrder(orderId: string): Promise<"settled" | "already" | "closed"> {
  const { data: moved, error } = await supabaseAdmin
    .from("orders")
    .update({ status: "paid", updated_at: new Date().toISOString() })
    .eq("id", orderId)
    .eq("status", "awaiting_payment")
    .select("id, store_id");
  if (error) throw new Error(`order paid update failed: ${error.message}`);
  if (!moved?.length) {
    const { data: o } = await supabaseAdmin
      .from("orders")
      .select("status")
      .eq("id", orderId)
      .maybeSingle();
    return o && (o.status === "cancelled" || o.status === "declined") ? "closed" : "already";
  }
  // Bought at an agreed offer price: that offer can't be used again.
  await markOfferUsed(orderId);

  // Take the unit(s) out of stock now that it is paid.
  const { data: items } = await supabaseAdmin
    .from("order_items")
    .select("variant_id, quantity")
    .eq("order_id", orderId);
  // Two buyers can pay for the last unit at once (checkout checks stock but
  // reserves nothing). Each decrement counts (changeStock), and an order that
  // took more than was left is flagged to the seller, who can send it or
  // decline it (which refunds the buyer).
  let oversold = false;
  for (const it of items ?? []) {
    if (!it.variant_id) continue;
    const change = await changeStock(it.variant_id, -it.quantity);
    if (change.tracked && "short" in change && change.short > 0) {
      const { data: v } = await supabaseAdmin
        .from("product_variants")
        .select("continue_selling_out_of_stock")
        .eq("id", it.variant_id)
        .maybeSingle();
      // A variant the seller sells past zero on purpose isn't oversold.
      if (!v?.continue_selling_out_of_stock) oversold = true;
    }
  }
  // Exactly once per order: only the caller that moved the order gets here.
  // Capped so a slow push or email service never holds up Paystack's webhook.
  await Promise.all([
    withTimeout(notifyNewOrder(orderId)),
    withTimeout(emailSeller(orderId, { kind: "new_order" }), 3000),
    withTimeout(tellBuyer(orderId, "paid"), 3000),
    trackCheckoutOutcome("payment_confirmed", moved[0]),
  ]);
  if (oversold) {
    console.error("order paid past stock", orderId);
    await withTimeout(notifyOversold(orderId));
  }
  return "settled";
}

import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { listOrderEvents, recordOrderEvent } from "@/lib/order-events.server";
import { notifyProblemReported, withTimeout } from "@/lib/push.server";
import { BANK_DISPUTE } from "@/lib/disputes";

// What Paystack says about a payment after it went through: a refund that
// landed or failed, and a buyer's bank taking the payment back (a chargeback).
// Called by the signed webhook only. Both were ignored until 2026-12-24.
//
// Payload shapes are from Paystack's published samples
// (github.com/PaystackOSS/doc-code-snippets, src/doc/payments/webhooks/events).
// Paystack repeats an event until it gets a 200, so each one is safe to
// repeat, and a write that fails throws so that it does.

type Data = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? `${v}` : "");

async function paymentFor(reference: string) {
  if (!reference) return null;
  const { data, error } = await supabaseAdmin
    .from("order_payments")
    .select("id, order_id, amount_kobo, status")
    .eq("method", "paystack")
    .eq("reference", reference)
    .maybeSingle();
  if (error) throw new Error(`payment read failed: ${error.message}`);
  return data;
}

async function setPayment(id: string, from: string, to: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("order_payments")
    .update({ status: to })
    .eq("id", id)
    .eq("status", from)
    .select("id");
  if (error) throw new Error(`payment update failed: ${error.message}`);
  return !!data?.length;
}

/** refund.failed: the buyer still has nothing, so the payment goes back to
 *  "confirmed". On a closed order that reads "Refund pending" to the buyer and
 *  puts it on staff's list (loadOwedRefunds).
 *  refund.processed: the money arrived. It also covers a refund somebody sent
 *  from Paystack's own dashboard, which we'd otherwise never hear about. */
export async function handleRefundEvent(event: string, data: Data): Promise<void> {
  if (event !== "refund.failed" && event !== "refund.processed") return;
  const payment = await paymentFor(text(data.transaction_reference));
  if (!payment) {
    console.error(event, "for a payment we don't know", text(data.transaction_reference));
    return;
  }
  const refundRef = text(data.refund_reference);

  if (event === "refund.failed") {
    const note = `The refund failed at Paystack${refundRef ? ` (${refundRef})` : ""}`;
    // A repeat of an old failure mustn't undo a refund sent since.
    const events = await listOrderEvents(payment.order_id);
    if (refundRef && events.some((e) => e.note === note)) return;
    const { data: order, error } = await supabaseAdmin
      .from("orders")
      .select("status")
      .eq("id", payment.order_id)
      .maybeSingle();
    if (error) throw new Error(`order read failed: ${error.message}`);
    // An order still waiting for payment had the wrong amount paid ("failed",
    // settlePaystackPayment): "confirmed" there would make it a paid order.
    const waiting = order?.status === "awaiting_payment" || order?.status === "awaiting_acceptance";
    await setPayment(payment.id, "refunded", waiting ? "failed" : "confirmed");
    console.error("refund failed; send it by hand", payment.order_id, refundRef);
    // Not on an order that's still live: there it would read as settling a
    // report the buyer still has open (SETTLEMENT_KINDS).
    if (waiting || order?.status === "cancelled" || order?.status === "declined") {
      await recordOrderEvent(payment.order_id, "refund_manual", note);
    }
    return;
  }

  if (Number(data.amount) < payment.amount_kobo) {
    console.warn("part of a payment was refunded", payment.order_id, text(data.amount));
    return;
  }
  if (await setPayment(payment.id, "confirmed", "refunded")) {
    await recordOrderEvent(payment.order_id, "refund_started", "Refunded in Paystack");
  }
}

/** charge.dispute.*: the buyer's bank wants the money back. The order gets a
 *  "disputed" event, which freezes the payout and puts it in front of staff.
 *  When the bank decides, a second one says how it ended: staff still release
 *  or refund, because what's right depends on what else happened. */
export async function handleBankDispute(event: string, data: Data): Promise<void> {
  if (!event.startsWith("charge.dispute.")) return;
  const transaction = (data.transaction ?? {}) as Data;
  const reference = text(transaction.reference) || text(data.transaction_reference);
  const id = text(data.id);
  const payment = await paymentFor(reference);
  if (!payment) {
    console.error(event, "for a payment we don't know", reference, id);
    return;
  }

  const resolved = event === "charge.dispute.resolve";
  const tag = `${BANK_DISPUTE} #${id} ${resolved ? "closed" : "opened"}`;
  const events = await listOrderEvents(payment.order_id);
  if (events.some((e) => e.note?.startsWith(tag))) return;

  const resolution = text(data.resolution);
  const due = text(data.dueAt);
  const note = resolved
    ? resolution === "declined"
      ? `${tag}: Paystack says it was declined, so the money should still be ours. Check it in Paystack, then release or refund.`
      : `${tag}: ${resolution || "resolved"}. The buyer's bank has probably taken the money back. Check it in Paystack before you do anything here.`
    : `${tag}: the buyer told their bank they didn't get what they paid for. Answer it in Paystack${due ? ` before ${due}` : " today"}, or it's lost.`;
  if (!(await recordOrderEvent(payment.order_id, "disputed", note))) {
    throw new Error("bank dispute not recorded");
  }
  if (!resolved) await withTimeout(notifyProblemReported(payment.order_id, true));
}

import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { checkPayment } from "@/lib/payment-check";
import { lookupTransaction, paystackConfigured } from "@/lib/paystack.server";

// Is the buyer's money really there? Asked before any seller is paid.
//
// order_payments saying "confirmed" isn't proof enough: the test site and the
// live one share a database, so a test-card order is confirmed there too, and
// until 2026-12-24 the live daily job would have paid it out in real money.
// Paystack is asked about each payment with this server's own key. A test
// payment doesn't exist for the live key (nor the reverse), and one that was
// refunded or charged back no longer reads as "success".

export type PaymentProof =
  | { state: "ok" }
  /** There's no such money: don't pay. */
  | { state: "none"; why: string }
  /** Couldn't find out: don't pay yet, ask again later. */
  | { state: "unsure"; why: string };

export async function proveOrderPaid(orderId: string): Promise<PaymentProof> {
  const [order, payments] = await Promise.all([
    supabaseAdmin.from("orders").select("total_kobo").eq("id", orderId).maybeSingle(),
    supabaseAdmin
      .from("order_payments")
      .select("method, reference, amount_kobo")
      .eq("order_id", orderId)
      .eq("status", "confirmed"),
  ]);
  if (order.error || payments.error || !order.data) {
    return { state: "unsure", why: "Couldn't read the order's payment. Try again." };
  }
  const rows = payments.data ?? [];
  if (rows.length === 0) {
    return {
      state: "none",
      why: "This order has no confirmed payment, so there's nothing to pay.",
    };
  }

  // The order's own payment and any extra delivery fee paid on top of it: the
  // payout counts both, so both have to be real.
  let provenKobo = 0;
  for (const p of rows) {
    // A bank transfer is only ever confirmed by hand, by someone who saw it.
    if (p.method === "paystack") {
      if (!paystackConfigured()) {
        return { state: "unsure", why: "Paystack isn't connected on this server." };
      }
      if (!p.reference) return { state: "none", why: "The payment has no Paystack reference." };
      let found: Awaited<ReturnType<typeof lookupTransaction>>;
      try {
        found = await lookupTransaction(p.reference);
      } catch {
        return { state: "unsure", why: "Couldn't check the payment with Paystack. Try again." };
      }
      if (!found.found) {
        return {
          state: "none",
          why: "Paystack has no such payment here. It was probably a test payment. Don't pay it.",
        };
      }
      const { transaction } = found;
      if (transaction.status !== "success") {
        return {
          state: "none",
          why: `Paystack says the buyer's payment is "${transaction.status}", so the seller isn't paid.`,
        };
      }
      const verdict = checkPayment(
        transaction,
        p.amount_kobo,
        process.env.PAYSTACK_SECRET_KEY ?? "",
      );
      if (verdict !== "ok") {
        return {
          state: "none",
          why:
            verdict === "wrong_mode"
              ? "That was a test payment, not real money."
              : "Paystack took a different amount from what the order says. Check it by hand.",
        };
      }
    }
    provenKobo += p.amount_kobo;
  }
  if (provenKobo < order.data.total_kobo) {
    return {
      state: "none",
      why: "The buyer has paid less than the order's total. Check it by hand.",
    };
  }
  return { state: "ok" };
}

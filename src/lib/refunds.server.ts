import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { paystackConfigured } from "@/lib/paystack.server";
import { loadOrderPayment, recordOrderEvent } from "@/lib/order-events.server";
import { isTopUpReference } from "@/lib/self-delivery";

// Gives a buyer their money back when an order closes after they paid.
//
// Oakmonte collects every payment (Paystack, on Oakmonte's account), so a
// refund is always Oakmonte's to send. When Paystack can do it, it does; when
// it can't -- no key on this server, a bank-transfer payment, or Paystack
// refusing -- the refund is recorded as owed and someone sends it by hand.
// Either way the order page shows where the money stands, because the refund
// state is derived from the payment row (see refundStateFor), not from
// whether this function got to the end.

export type RefundPlan =
  | { kind: "none" }
  | { kind: "paystack"; paymentId: string; reference: string }
  | { kind: "manual"; paymentId: string; reason: string };

type PaymentLike = {
  id: string;
  method: string;
  status: string;
  reference: string | null;
};

/** What to do about a payment once its order is declined. Pure, so the
 *  decision is testable without Paystack or a database. */
export function planRefund(payment: PaymentLike | null, paystackReady: boolean): RefundPlan {
  // Nothing was taken (still pending, failed) or it's already been returned.
  if (!payment || payment.status !== "confirmed") return { kind: "none" };
  if (payment.method !== "paystack") {
    return { kind: "manual", paymentId: payment.id, reason: "Paid by bank transfer" };
  }
  if (!payment.reference) {
    return {
      kind: "manual",
      paymentId: payment.id,
      reason: "No Paystack reference on the payment",
    };
  }
  if (!paystackReady) {
    return { kind: "manual", paymentId: payment.id, reason: "Paystack isn't connected" };
  }
  return { kind: "paystack", paymentId: payment.id, reference: payment.reference };
}

export type PaystackRefundResult = { ok: true; status: string } | { ok: false; message: string };

/** POST /refund for the whole transaction. Never throws: a refund that can't
 *  be started is a state to record, not an error to bubble up through a
 *  decline that has already happened. `fetchImpl` is for tests only. */
export async function requestPaystackRefund(
  reference: string,
  opts: { secretKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<PaystackRefundResult> {
  const secretKey = opts.secretKey ?? process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) return { ok: false, message: "Paystack isn't connected" };
  const doFetch = opts.fetchImpl ?? fetch;
  try {
    const res = await doFetch("https://api.paystack.co/refund", {
      method: "POST",
      headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
      // No amount: a decline returns everything, delivery included, because no
      // courier was ever booked.
      body: JSON.stringify({ transaction: reference }),
    });
    const payload = (await res.json().catch(() => null)) as {
      status?: boolean;
      message?: string;
      data?: { status?: string };
    } | null;
    if (!res.ok || !payload?.status) {
      return { ok: false, message: payload?.message ?? `Paystack ${res.status}` };
    }
    // Paystack queues refunds ("pending" / "processing"); one it has already
    // marked failed is not a refund.
    const status = String(payload.data?.status ?? "pending");
    if (status === "failed") return { ok: false, message: payload.message ?? "Refund failed" };
    return { ok: true, status };
  } catch (err) {
    console.error("paystack refund request failed", err);
    return { ok: false, message: "Couldn't reach Paystack" };
  }
}

export type RefundOutcome = { outcome: "refunded" | "manual" | "none"; note?: string };

/** Sends back any extra delivery money the buyer paid on top (see
 *  self-delivery.ts). Never throws; one Paystack won't take is logged for a
 *  hand refund alongside the main one. */
async function refundDeliveryTopUps(orderId: string): Promise<void> {
  const { data } = await supabaseAdmin
    .from("order_payments")
    .select("id, reference")
    .eq("order_id", orderId)
    .eq("method", "paystack")
    .eq("status", "confirmed")
    .like("reference", "dlv%");
  for (const row of data ?? []) {
    if (!isTopUpReference(row.reference) || !row.reference) continue;
    const result = await requestPaystackRefund(row.reference);
    if (result.ok) {
      await supabaseAdmin
        .from("order_payments")
        .update({ status: "refunded" })
        .eq("id", row.id)
        .eq("status", "confirmed");
    } else {
      console.error("manual top-up refund needed", orderId, result.message);
      await recordOrderEvent(
        orderId,
        "refund_manual",
        `Extra delivery fee: Paystack refused (${result.message})`,
      );
    }
  }
}

/** The buyer's money is on its way back: the payment row says so, which is
 *  what both order pages and the staff list read. */
async function markRefunded(paymentId: string): Promise<boolean> {
  const { error } = await supabaseAdmin
    .from("order_payments")
    .update({ status: "refunded" })
    .eq("id", paymentId)
    .in("status", ["confirmed", "failed"]);
  // No row matching is fine: Paystack's own "refund.processed" got here first.
  if (error) console.error("payment not marked refunded", paymentId, error.message);
  return !error;
}

/* ---------- refunds a person has to send (/staff/disputes) ---------- */

type RefundPayment = {
  id: string;
  order_id: string;
  method: string;
  amount_kobo: number;
  reference: string | null;
  status: string;
  confirmed_at: string | null;
};

export type OwedRefund = {
  paymentId: string;
  orderId: string;
  orderStatus: string;
  amountKobo: number;
  reference: string | null;
  /** Paystack can be asked again; a bank transfer can only be sent by hand. */
  canRetry: boolean;
  why: string;
  buyer: { name: string | null; email: string | null };
};

const CLOSED = new Set(["declined", "cancelled"]);

/** Which of one order's payments still have to go back. Read from the payment
 *  rows, not from an event, so a refund whose bookkeeping was lost still shows:
 *   - the order closed and the payment is still "confirmed";
 *   - Paystack took a different amount from what was asked ("failed", see
 *     settlePaystackPayment), so the order never counted as paid;
 *   - the extra delivery fee was paid twice: every one after the first. */
export function refundsOwedOn(
  orderStatus: string,
  payments: RefundPayment[],
): { payment: RefundPayment; why: string }[] {
  const out: { payment: RefundPayment; why: string }[] = [];
  const topUps = payments
    .filter((p) => p.status === "confirmed" && isTopUpReference(p.reference))
    .sort((a, b) => (a.confirmed_at ?? "").localeCompare(b.confirmed_at ?? ""));
  for (const payment of payments) {
    if (payment.status === "failed") {
      out.push({ payment, why: "Paystack took a different amount from what the order asked" });
    } else if (payment.status !== "confirmed") {
      continue;
    } else if (CLOSED.has(orderStatus)) {
      out.push({ payment, why: `The order is ${orderStatus} and the money hasn't gone back` });
    } else if (topUps.indexOf(payment) > 0) {
      out.push({ payment, why: "The buyer paid the extra delivery fee twice" });
    }
  }
  return out;
}

const PAYMENT_COLUMNS = "id, order_id, method, amount_kobo, reference, status, confirmed_at";

export async function loadOwedRefunds(): Promise<OwedRefund[]> {
  const [closed, wrongAmount, topUps] = await Promise.all([
    supabaseAdmin
      .from("order_payments")
      .select("order_id, orders!inner(status)")
      .eq("status", "confirmed")
      .in("orders.status", [...CLOSED])
      .order("created_at", { ascending: false })
      .limit(100),
    supabaseAdmin
      .from("order_payments")
      .select("order_id")
      .eq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(100),
    supabaseAdmin
      .from("order_payments")
      .select("order_id")
      .eq("status", "confirmed")
      .like("reference", "dlv%")
      .order("created_at", { ascending: false })
      .limit(1000),
  ]);
  const failed = closed.error ?? wrongAmount.error ?? topUps.error;
  if (failed) throw new Error(`owed refunds: ${failed.message}`);
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const t of topUps.data ?? []) {
    if (seen.has(t.order_id)) twice.add(t.order_id);
    seen.add(t.order_id);
  }
  const ids = [
    ...new Set([
      ...(closed.data ?? []).map((p) => p.order_id),
      ...(wrongAmount.data ?? []).map((p) => p.order_id),
      ...twice,
    ]),
  ].slice(0, 200);
  if (ids.length === 0) return [];

  const [orders, payments, notes] = await Promise.all([
    supabaseAdmin.from("orders").select("id, status, guest_email, buyer_id, ship_to").in("id", ids),
    supabaseAdmin.from("order_payments").select(PAYMENT_COLUMNS).in("order_id", ids),
    supabaseAdmin
      .from("order_events")
      .select("order_id, note, created_at")
      .in("order_id", ids)
      .eq("kind", "refund_manual")
      .order("created_at", { ascending: false }),
  ]);
  const unread = orders.error ?? payments.error ?? notes.error;
  if (unread) throw new Error(`owed refunds: ${unread.message}`);
  const buyerIds = [
    ...new Set((orders.data ?? []).flatMap((o) => (o.buyer_id ? [o.buyer_id] : []))),
  ];
  const { data: profiles } = buyerIds.length
    ? await supabaseAdmin
        .from("profiles")
        .select("id, display_name, personal_email")
        .in("id", buyerIds)
    : { data: [] };

  return ids.flatMap((id) => {
    const order = (orders.data ?? []).find((o) => o.id === id);
    if (!order) return [];
    const profile = (profiles ?? []).find((p) => p.id === order.buyer_id);
    const shipTo = (order.ship_to ?? {}) as { name?: unknown };
    const note = (notes.data ?? []).find((n) => n.order_id === id)?.note;
    return refundsOwedOn(
      order.status,
      (payments.data ?? []).filter((p) => p.order_id === id),
    ).map(({ payment, why }) => ({
      paymentId: payment.id,
      orderId: id,
      orderStatus: order.status,
      amountKobo: payment.amount_kobo,
      reference: payment.reference,
      canRetry: payment.method === "paystack" && !!payment.reference,
      why: note ? `${why}. ${note}` : why,
      buyer: {
        name: (typeof shipTo.name === "string" && shipTo.name) || profile?.display_name || null,
        email: order.guest_email || profile?.personal_email || null,
      },
    }));
  });
}

/** Staff settling one: "retry" asks Paystack again, "sent" records that
 *  someone returned the money by hand. Decided again from fresh rows, so a
 *  second tap finds nothing owed. */
export async function settleOwedRefund(
  paymentId: string,
  action: "retry" | "sent",
): Promise<{ ok: true; orderId: string } | { ok: false; status: 404 | 409 | 502; error: string }> {
  const { data: one, error } = await supabaseAdmin
    .from("order_payments")
    .select("order_id")
    .eq("id", paymentId)
    .maybeSingle();
  if (error) return { ok: false, status: 502, error: "Couldn't read the payment. Try again." };
  if (!one) return { ok: false, status: 404, error: "Not found" };
  const [order, payments] = await Promise.all([
    supabaseAdmin.from("orders").select("status").eq("id", one.order_id).maybeSingle(),
    supabaseAdmin.from("order_payments").select(PAYMENT_COLUMNS).eq("order_id", one.order_id),
  ]);
  if (order.error || payments.error || !order.data) {
    return { ok: false, status: 502, error: "Couldn't read the order. Try again." };
  }
  const owed = refundsOwedOn(order.data.status, payments.data ?? []).find(
    (r) => r.payment.id === paymentId,
  );
  if (!owed) {
    return { ok: false, status: 409, error: "Nothing is owed on this payment now. Refresh." };
  }

  let note = "Sent by hand by Oakmonte";
  if (action === "retry") {
    if (owed.payment.method !== "paystack" || !owed.payment.reference) {
      return { ok: false, status: 409, error: "Paystack can't return this one. Send it by hand." };
    }
    const result = await requestPaystackRefund(owed.payment.reference);
    if (!result.ok) {
      return { ok: false, status: 409, error: `Paystack refused: ${result.message}` };
    }
    note = `Paystack refund ${result.status}`;
  }
  if (!(await markRefunded(paymentId))) {
    return {
      ok: false,
      status: 502,
      error:
        action === "retry"
          ? "Paystack took the refund, but we couldn't save that. Check it in Paystack, then mark it as sent."
          : "Couldn't save that. Try again.",
    };
  }
  // On an order that's still open this was only the second of two top-ups; an
  // event here would read as the whole order's money going back.
  if (CLOSED.has(order.data.status) || owed.payment.status === "failed") {
    await recordOrderEvent(one.order_id, "refund_started", note);
  }
  return { ok: true, orderId: one.order_id };
}

/** Refunds the payment behind an order that has just been declined, and any
 *  extra delivery fee paid on top of it. */
export async function refundOrderPayment(orderId: string): Promise<RefundOutcome> {
  await refundDeliveryTopUps(orderId);
  const payment = await loadOrderPayment(orderId);
  const plan = planRefund(payment, paystackConfigured());
  if (plan.kind === "none") return { outcome: "none" };

  if (plan.kind === "manual") {
    console.error("manual refund needed", orderId, plan.reason);
    await recordOrderEvent(orderId, "refund_manual", plan.reason);
    return { outcome: "manual", note: plan.reason };
  }

  const result = await requestPaystackRefund(plan.reference);
  if (!result.ok) {
    console.error("manual refund needed", orderId, result.message);
    await recordOrderEvent(orderId, "refund_manual", `Paystack refused: ${result.message}`);
    return { outcome: "manual", note: result.message };
  }

  // Only now, with Paystack holding the refund, does the payment say so.
  const { error } = await supabaseAdmin
    .from("order_payments")
    .update({ status: "refunded" })
    .eq("id", plan.paymentId)
    .eq("status", "confirmed");
  if (error) {
    // The money is on its way back but the row still says confirmed, so the
    // order reads "refund pending". Leave a trail for whoever reconciles it --
    // retrying the refund would be refused by Paystack anyway.
    console.error("refund sent but payment row not updated", orderId, error);
    await recordOrderEvent(
      orderId,
      "refund_started",
      `Paystack accepted the refund (${result.status}); payment row not updated`,
    );
    return { outcome: "refunded" };
  }
  await recordOrderEvent(orderId, "refund_started", `Paystack refund ${result.status}`);
  return { outcome: "refunded" };
}

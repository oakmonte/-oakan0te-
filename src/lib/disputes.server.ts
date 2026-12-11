import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { listOrderEvents, loadPaymentStatuses, recordOrderEvent } from "@/lib/order-events.server";
import {
  loadPayoutHold,
  markDelivered,
  releaseHeldPayout,
  type PayoutHold,
} from "@/lib/delivery-release.server";
import { isSelfDelivered } from "@/lib/self-delivery";
import { refundOrderPayment, type RefundOutcome } from "@/lib/refunds.server";
import { sellerPayoutKobo } from "@/lib/self-delivery";
import { disputeActions, openDispute, type DisputeActions } from "@/lib/disputes";

// The database side of the staff "Disputes & payouts" desk (/staff/disputes);
// the rules are in disputes.ts. Server-only: every caller has passed
// requireStaff() first.
//
// A buyer's problem report (api.orders.$orderId.problem) is a "disputed"
// order event on a delivered courier order whose payout is held. Staff settle
// it one of two ways, and both hinge on the order still being "delivered"
// with no seller payout_ledger row:
//
//   Release -- releaseHeldPayout: the seller is paid (ledger row + transfer)
//              and a "released" event is recorded.
//   Refund  -- the order is claimed "delivered" -> "cancelled" (compare-and-
//              set), then refundOrderPayment returns the buyer's money and
//              records refund_started / refund_manual. Every path that pays a
//              seller (payOutOrder) only pays a "delivered" order and re-checks
//              that after writing its ledger row, so nothing pays a refunded
//              order afterwards. See payouts.server.ts for the race.

export type DisputeRow = {
  orderId: string;
  store: { id: string | null; name: string | null; handle: string | null };
  buyer: { name: string | null; email: string | null; guest: boolean };
  status: string;
  itemsKobo: number;
  deliveryKobo: number;
  totalKobo: number;
  sellerShareKobo: number;
  paymentStatus: string | null;
  deliveryMethod: string;
  courierName: string | null;
  trackingUrl: string | null;
  deliveredAt: string | null;
  reportedAt: string;
  report: string | null;
  hold: PayoutHold;
  payout: { status: string; amountKobo: number; note: string | null } | null;
  actions: DisputeActions;
};

const DISPUTE_SCAN = 300;

export async function loadOpenDisputes(): Promise<DisputeRow[]> {
  const { data: reported, error } = await supabaseAdmin
    .from("order_events")
    .select("order_id")
    .eq("kind", "disputed")
    .order("created_at", { ascending: false })
    .limit(DISPUTE_SCAN);
  if (error) throw new Error(`disputes: ${error.message}`);
  const reportedIds = [...new Set((reported ?? []).map((r) => r.order_id))];
  if (reportedIds.length === 0) return [];

  const { data: events, error: eventsErr } = await supabaseAdmin
    .from("order_events")
    .select("order_id, kind, note, created_at")
    .in("order_id", reportedIds)
    .order("created_at", { ascending: true });
  if (eventsErr) throw new Error(`disputes: ${eventsErr.message}`);
  const byOrder = new Map<string, { kind: string; note: string | null; at: string }[]>();
  for (const e of events ?? []) {
    const list = byOrder.get(e.order_id) ?? [];
    list.push({ kind: e.kind, note: e.note, at: e.created_at });
    byOrder.set(e.order_id, list);
  }
  const open = reportedIds
    .map((id) => ({ id, dispute: openDispute(byOrder.get(id) ?? []) }))
    .filter((o): o is { id: string; dispute: NonNullable<ReturnType<typeof openDispute>> } =>
      Boolean(o.dispute),
    );
  if (open.length === 0) return [];
  const ids = open.map((o) => o.id);

  const { data: orders, error: ordersErr } = await supabaseAdmin
    .from("orders")
    .select(
      "id, store_id, buyer_id, guest_email, ship_to, status, items_total_kobo, delivery_fee_kobo, seller_delivery_kobo, total_kobo, delivery_method, courier_name, tracking_url, updated_at",
    )
    .in("id", ids);
  if (ordersErr) throw new Error(`disputes: ${ordersErr.message}`);

  const storeIds = [...new Set((orders ?? []).flatMap((o) => (o.store_id ? [o.store_id] : [])))];
  const buyerIds = [...new Set((orders ?? []).flatMap((o) => (o.buyer_id ? [o.buyer_id] : [])))];
  const [stores, profiles, ledger, payments] = await Promise.all([
    storeIds.length
      ? supabaseAdmin.from("stores").select("id, brand_name, store_username").in("id", storeIds)
      : Promise.resolve({ data: [], error: null }),
    buyerIds.length
      ? supabaseAdmin
          .from("profiles")
          .select("id, display_name, personal_username, personal_email")
          .in("id", buyerIds)
      : Promise.resolve({ data: [], error: null }),
    supabaseAdmin
      .from("payout_ledger")
      .select("order_id, status, amount_kobo, note")
      .eq("kind", "seller")
      .in("order_id", ids),
    loadPaymentStatuses(ids),
  ]);
  if (ledger.error) throw new Error(`disputes: ${ledger.error.message}`);

  const rows: DisputeRow[] = [];
  for (const { id, dispute } of open) {
    const o = (orders ?? []).find((x) => x.id === id);
    if (!o) continue;
    const orderEvents = byOrder.get(id) ?? [];
    const store = (stores.data ?? []).find((s) => s.id === o.store_id);
    const profile = (profiles.data ?? []).find((p) => p.id === o.buyer_id);
    const shipTo = (o.ship_to ?? {}) as { name?: unknown };
    const paid = (ledger.data ?? []).find((l) => l.order_id === id) ?? null;
    const hold = await loadPayoutHold({ ...o, events: orderEvents });
    rows.push({
      orderId: id,
      store: {
        id: o.store_id,
        name: store?.brand_name ?? null,
        handle: store?.store_username ?? null,
      },
      buyer: {
        name:
          (typeof shipTo.name === "string" && shipTo.name) ||
          profile?.display_name ||
          profile?.personal_username ||
          null,
        email: o.guest_email || profile?.personal_email || null,
        guest: !o.buyer_id,
      },
      status: o.status,
      itemsKobo: o.items_total_kobo,
      deliveryKobo: o.delivery_fee_kobo,
      totalKobo: o.total_kobo,
      sellerShareKobo: sellerPayoutKobo({
        itemsKobo: o.items_total_kobo,
        deliveryKobo: o.delivery_fee_kobo,
        deliveryMethod: o.delivery_method,
        sellerDeliveryKobo: o.seller_delivery_kobo,
      }),
      paymentStatus: payments.get(id) ?? null,
      deliveryMethod: o.delivery_method,
      courierName: o.courier_name,
      trackingUrl: o.tracking_url,
      deliveredAt: orderEvents.find((e) => e.kind === "delivered")?.at ?? null,
      reportedAt: dispute.at,
      report: dispute.note,
      hold,
      payout: paid ? { status: paid.status, amountKobo: paid.amount_kobo, note: paid.note } : null,
      actions: disputeActions({
        status: o.status,
        open: true,
        sellerPaid: !!paid,
        selfDelivered: isSelfDelivered(o.delivery_method),
      }),
    });
  }
  return rows;
}

async function sellerLedgerRow(orderId: string) {
  const { data, error } = await supabaseAdmin
    .from("payout_ledger")
    .select("id, status, amount_kobo, note")
    .eq("order_id", orderId)
    .eq("kind", "seller")
    .limit(1);
  if (error) throw new Error(`ledger read failed: ${error.message}`);
  return data?.[0] ?? null;
}

type Loaded = {
  order: {
    id: string;
    status: string;
    store_id: string | null;
    updated_at: string;
    total_kobo: number;
    delivery_method: string | null;
  };
  actions: DisputeActions;
};

/** The order and what may be done about it, read fresh for an action. */
async function loadForAction(orderId: string): Promise<Loaded | null> {
  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select("id, status, store_id, updated_at, total_kobo, delivery_method")
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw new Error(`order read failed: ${error.message}`);
  if (!order) return null;
  // listOrderEvents degrades to [] on error, which reads as "not open": an
  // action that can't see the report refuses rather than guesses.
  const events = await listOrderEvents(orderId);
  const paid = await sellerLedgerRow(orderId);
  return {
    order,
    actions: disputeActions({
      status: order.status,
      open: openDispute(events) !== null,
      sellerPaid: paid !== null,
      selfDelivered: isSelfDelivered(order.delivery_method),
    }),
  };
}

export type ActionResult<T> =
  | ({ ok: true } & T)
  | { ok: false; status: 404 | 409 | 500; error: string };

/** Release to seller. Idempotent: a second call finds the ledger row (or the
 *  "released" event) and refuses, so the seller can't be paid twice. */
export async function releaseDispute(
  orderId: string,
): Promise<ActionResult<{ payout: { status: string; amountKobo: number; note: string | null } }>> {
  const loaded = await loadForAction(orderId);
  if (!loaded) return { ok: false, status: 404, error: "Not found" };
  if (!loaded.actions.release) {
    return { ok: false, status: 409, error: loaded.actions.blocked ?? "Can't release this one." };
  }
  // A self-delivered order reported while on its way is still "shipped":
  // releasing it delivers it, which pays the seller.
  const paid =
    loaded.order.status === "shipped"
      ? await markDelivered(orderId, "Released by Oakmonte staff")
      : await releaseHeldPayout(orderId, "Released by Oakmonte staff");
  const row = await sellerLedgerRow(orderId);
  if (!paid) {
    return {
      ok: false,
      status: 409,
      error: row
        ? "The seller's payout started another way just now. Nothing more was sent."
        : "Nothing was paid: the order changed while this ran. Refresh and look again.",
    };
  }
  return {
    ok: true,
    payout: row
      ? { status: row.status, amountKobo: row.amount_kobo, note: row.note }
      : { status: "owed", amountKobo: 0, note: null },
  };
}

const REFUND_NOTE = "Refunded by Oakmonte after the buyer reported a problem";

/** Refund buyer. Claims the order "delivered" -> "cancelled" first, so a
 *  second tap, or a release racing this, finds nothing to claim; then checks
 *  no payout row slipped in before the claim (and gives the order back if one
 *  did). Only then is the money sent back. The units are not restocked: the
 *  buyer has them. */
export async function refundDispute(
  orderId: string,
): Promise<ActionResult<{ refund: RefundOutcome; totalKobo: number }>> {
  const loaded = await loadForAction(orderId);
  if (!loaded) return { ok: false, status: 404, error: "Not found" };
  if (!loaded.actions.refund) {
    return { ok: false, status: 409, error: loaded.actions.blocked ?? "Can't refund this one." };
  }
  const { order } = loaded;

  const { data: claimed, error: claimErr } = await supabaseAdmin
    .from("orders")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", orderId)
    // Delivered, or a self-delivered order reported while still on its way.
    .eq("status", order.status === "shipped" ? "shipped" : "delivered")
    .select("id");
  if (claimErr) {
    console.error("dispute refund: claim failed", orderId, claimErr);
    return { ok: false, status: 500, error: "Couldn't refund. Nothing changed; try again." };
  }
  if (!claimed?.length) {
    return { ok: false, status: 409, error: "The order changed just now. Refresh and look again." };
  }

  // The mirror of payOutOrder's check: a payer that wrote its row before our
  // claim landed is about to pay, so give the order back and stop.
  let payoutRow: Awaited<ReturnType<typeof sellerLedgerRow>> | "unknown" = "unknown";
  for (let attempt = 0; attempt < 3 && payoutRow === "unknown"; attempt++) {
    try {
      payoutRow = await sellerLedgerRow(orderId);
    } catch (err) {
      console.error("dispute refund: ledger check failed", orderId, err);
    }
  }
  if (payoutRow !== null) {
    await supabaseAdmin
      .from("orders")
      .update({ status: order.status, updated_at: order.updated_at })
      .eq("id", orderId)
      .eq("status", "cancelled");
    return {
      ok: false,
      status: 409,
      error:
        payoutRow === "unknown"
          ? "Couldn't confirm the seller hasn't been paid, so nothing was refunded. Try again."
          : "The seller's payout started at the same moment, so nothing was refunded.",
    };
  }

  await recordOrderEvent(orderId, "cancelled", REFUND_NOTE);
  const refund = await refundOrderPayment(orderId);
  return { ok: true, refund, totalKobo: order.total_kobo };
}

export type OwedPayout = {
  id: string;
  orderId: string;
  orderStatus: string | null;
  store: { id: string | null; name: string | null; handle: string | null };
  amountKobo: number;
  note: string | null;
  createdAt: string;
};

/** Seller payouts still owed: a transfer that failed, never started, or is
 *  still in flight. Retry is in payouts.server.ts (retryOwedPayout). */
export async function loadOwedPayouts(): Promise<OwedPayout[]> {
  const { data, error } = await supabaseAdmin
    .from("payout_ledger")
    .select("id, order_id, store_id, amount_kobo, note, created_at")
    .eq("kind", "seller")
    .eq("status", "owed")
    .gt("amount_kobo", 0)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(`owed payouts: ${error.message}`);
  const rows = data ?? [];
  if (rows.length === 0) return [];
  const storeIds = [...new Set(rows.flatMap((r) => (r.store_id ? [r.store_id] : [])))];
  const [stores, orders] = await Promise.all([
    storeIds.length
      ? supabaseAdmin.from("stores").select("id, brand_name, store_username").in("id", storeIds)
      : Promise.resolve({ data: [], error: null }),
    supabaseAdmin
      .from("orders")
      .select("id, status")
      .in(
        "id",
        rows.map((r) => r.order_id),
      ),
  ]);
  return rows.map((r) => {
    const store = (stores.data ?? []).find((s) => s.id === r.store_id);
    return {
      id: r.id,
      orderId: r.order_id,
      orderStatus: (orders.data ?? []).find((o) => o.id === r.order_id)?.status ?? null,
      store: {
        id: r.store_id,
        name: store?.brand_name ?? null,
        handle: store?.store_username ?? null,
      },
      amountKobo: r.amount_kobo,
      note: r.note,
      createdAt: r.created_at,
    };
  });
}

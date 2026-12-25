import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { listOrderEvents, loadPaymentStatuses, recordOrderEvent } from "@/lib/order-events.server";
import {
  loadHandChecks,
  loadPayoutHold,
  loadUnpaidDeliveries,
  markDelivered,
  needsHand,
  releaseHeldPayout,
  type PayoutHold,
} from "@/lib/delivery-release.server";
import { tellBuyer } from "@/lib/notices.server";
import { declineOrder } from "@/lib/order-decline.server";
import { withTimeout } from "@/lib/push.server";
import { refundOrderPayment, type RefundOutcome } from "@/lib/refunds.server";
import { sellerPayoutKobo } from "@/lib/self-delivery";
import { disputeActions, openDispute, type DisputeActions } from "@/lib/disputes";

// The database side of the staff "Disputes & payouts" desk (/staff/disputes);
// the rules are in disputes.ts. Server-only: every caller has passed
// requireStaff() first.
//
// A buyer's problem report (api.orders.$orderId.problem) or their bank's
// (paystack-events.server.ts) is a "disputed" order event. It stays open until
// money moves or staff close it, wherever the order gets to meanwhile. Staff
// also settle sent orders nobody confirmed for a week (loadUnconfirmed). They
// do it one of two ways, both only while there's no seller payout_ledger row:
//
//   Release -- the seller is paid (ledger row + transfer) and a "released"
//              event is recorded. An order still on its way is delivered first.
//   Refund  -- the order is claimed from the status it was read in ->
//              "cancelled" (compare-and-set), then refundOrderPayment returns the buyer's money and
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
  const open = openDispute(events) !== null;
  return {
    order,
    actions: disputeActions({
      status: order.status,
      open,
      sellerPaid: paid !== null,
      unconfirmed: !open && order.status === "shipped" && (await needsHand(orderId)),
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
  const note = "Released by Oakmonte staff";
  if (loaded.order.status === "shipped") {
    // Nothing to release until it counts as delivered. If this doesn't move
    // it, something else just did, and the release below finds that out.
    await markDelivered(orderId, note, { pay: false });
  }
  const release = await releaseHeldPayout(orderId, note, { staff: true });
  const row = await sellerLedgerRow(orderId);
  if (row) {
    return {
      ok: true,
      payout: { status: row.status, amountKobo: row.amount_kobo, note: row.note },
    };
  }
  const why = "why" in release ? release.why : "The order changed while this ran.";
  return {
    ok: false,
    status: 409,
    error:
      release.state === "queued"
        ? `The report is settled, but the seller isn't paid yet: ${why} It's under "Delivered, not paid".`
        : `Nothing was paid: ${why}`,
  };
}

/** Puts a report away when there's no money left to move: the seller was
 *  already paid, or the order is already closed. */
export async function closeDispute(orderId: string): Promise<ActionResult<object>> {
  const loaded = await loadForAction(orderId);
  if (!loaded) return { ok: false, status: 404, error: "Not found" };
  if (!loaded.actions.close) {
    return { ok: false, status: 409, error: "Release it or refund it instead." };
  }
  // Not "released" on the way to a payout: the order is closed or paid.
  if (!(await recordOrderEvent(orderId, "released", "Report closed by Oakmonte staff"))) {
    return { ok: false, status: 500, error: "Couldn't save that. Try again." };
  }
  return { ok: true };
}

const DECLINE_NOTE = "You reported a problem, so Oakmonte refunded you.";
const UNCONFIRMED_REFUND_NOTE = "Refunded by Oakmonte: nobody could confirm it arrived";
const REFUND_NOTE = "Refunded by Oakmonte after the buyer reported a problem";

/** Refund buyer. Claims the order (delivered or on its way) -> "cancelled" first, so a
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

  if (order.status === "paid") {
    // Still with the seller: that's a decline, and the units go back in stock.
    if (!order.store_id) {
      return { ok: false, status: 409, error: "The store is gone. Refund it in Paystack." };
    }
    const declined = await declineOrder({
      orderId,
      storeId: order.store_id,
      reason: DECLINE_NOTE,
    });
    return declined.ok
      ? { ok: true, refund: declined.refund, totalKobo: order.total_kobo }
      : declined;
  }
  const reported = openDispute(await listOrderEvents(orderId)) !== null;

  const { data: claimed, error: claimErr } = await supabaseAdmin
    .from("orders")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", orderId)
    .eq("status", order.status)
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

  await recordOrderEvent(orderId, "cancelled", reported ? REFUND_NOTE : UNCONFIRMED_REFUND_NOTE);
  const refund = await refundOrderPayment(orderId);
  await withTimeout(tellBuyer(orderId, "refunded"), 3000);
  return { ok: true, refund, totalKobo: order.total_kobo };
}

type StoreRef = { id: string | null; name: string | null; handle: string | null };

export type UnconfirmedRow = {
  orderId: string;
  store: StoreRef;
  buyer: { name: string | null; email: string | null; phone: string | null };
  totalKobo: number;
  sellerShareKobo: number;
  sellerCarries: boolean;
  courierName: string | null;
  trackingUrl: string | null;
  sentAt: string;
  collectedAt: string | null;
};

export type UnpaidRow = {
  orderId: string;
  store: StoreRef;
  sellerShareKobo: number;
  deliveredAt: string;
  decided: boolean;
};

const LISTED = 100;

/** Orders and their stores for the two lists below. */
async function loadListed(ids: string[]) {
  const { data: orders, error } = await supabaseAdmin
    .from("orders")
    .select(
      "id, store_id, buyer_id, guest_email, ship_to, items_total_kobo, delivery_fee_kobo, seller_delivery_kobo, total_kobo, delivery_method, courier_name, tracking_url",
    )
    .in("id", ids);
  if (error) throw new Error(`orders: ${error.message}`);
  const storeIds = [...new Set((orders ?? []).flatMap((o) => (o.store_id ? [o.store_id] : [])))];
  const buyerIds = [...new Set((orders ?? []).flatMap((o) => (o.buyer_id ? [o.buyer_id] : [])))];
  const [stores, buyers] = await Promise.all([
    storeIds.length
      ? supabaseAdmin.from("stores").select("id, brand_name, store_username").in("id", storeIds)
      : Promise.resolve({ data: [] }),
    buyerIds.length
      ? supabaseAdmin.from("profiles").select("id, display_name, personal_email").in("id", buyerIds)
      : Promise.resolve({ data: [] }),
  ]);
  return new Map(
    (orders ?? []).map((o) => {
      const store = (stores.data ?? []).find((s) => s.id === o.store_id);
      const buyer = (buyers.data ?? []).find((b) => b.id === o.buyer_id);
      const shipTo = (o.ship_to ?? {}) as { name?: unknown; phone?: unknown };
      const text = (v: unknown) => (typeof v === "string" && v ? v : null);
      return [
        o.id,
        {
          store: {
            id: o.store_id,
            name: store?.brand_name ?? null,
            handle: store?.store_username ?? null,
          },
          buyer: {
            name: text(shipTo.name) ?? buyer?.display_name ?? null,
            email: o.guest_email || buyer?.personal_email || null,
            phone: text(shipTo.phone),
          },
          totalKobo: o.total_kobo,
          sellerShareKobo: sellerPayoutKobo({
            itemsKobo: o.items_total_kobo,
            deliveryKobo: o.delivery_fee_kobo,
            deliveryMethod: o.delivery_method,
            sellerDeliveryKobo: o.seller_delivery_kobo,
          }),
          courierName: o.courier_name,
          trackingUrl: o.tracking_url,
        },
      ] as const;
    }),
  );
}

/** Sent a week ago or more, and nobody can say it arrived (needsHandCheck).
 *  Longest waiting first. */
export async function loadUnconfirmed(): Promise<UnconfirmedRow[]> {
  const rows = (await loadHandChecks()).slice(0, LISTED);
  if (rows.length === 0) return [];
  const orders = await loadListed(rows.map((r) => r.id));
  return rows.flatMap((r) => {
    const o = orders.get(r.id);
    if (!o) return [];
    return [
      {
        orderId: r.id,
        ...o,
        sellerCarries: r.sellerCarries,
        sentAt: r.sentAt,
        collectedAt: r.collectedAt,
      },
    ];
  });
}

/** Delivered, and the seller's payout never got written down. The daily cron
 *  tries each of these too, so one that stays here has a reason. */
export async function loadUnpaid(): Promise<UnpaidRow[]> {
  const rows = (await loadUnpaidDeliveries()).slice(0, LISTED);
  if (rows.length === 0) return [];
  const orders = await loadListed(rows.map((r) => r.id));
  return rows.flatMap((r) => {
    const o = orders.get(r.id);
    if (!o) return [];
    return [
      {
        orderId: r.id,
        store: o.store,
        sellerShareKobo: o.sellerShareKobo,
        deliveredAt: r.deliveredAt,
        decided: r.decided,
      },
    ];
  });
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

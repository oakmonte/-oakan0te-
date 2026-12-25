import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { recordOrderEvent } from "@/lib/order-events.server";
import { declineOrder, type DeclineResult } from "@/lib/order-decline.server";
import { emailSeller } from "@/lib/notices.server";
import { notifyUnsentReminder, notifyRefundRequested, withTimeout } from "@/lib/push.server";
import { isTopUpReference } from "@/lib/self-delivery";
import { orderRef } from "@/lib/order-status";
import {
  buyerCanRequest,
  buyerRequestFrom,
  daysWaiting,
  nudgeDue,
  onStaffList,
  refundRequestedAt,
  waitingSince,
} from "@/lib/unsent-orders";

// The database side of unsent-orders.ts: paid orders the seller hasn't sent.
// Staff callers have passed requireStaff(); the buyer's request is checked by
// its route (same access rule as the order page).

type Facts = {
  id: string;
  storeId: string | null;
  buyerId: string | null;
  createdAt: string;
  since: string;
  requestedAt: string | null;
};

const SCAN = 500;

/** Every paid (unsent) order, or just the given ones, with its waiting clock. */
async function loadUnsent(orderIds?: string[]): Promise<Facts[]> {
  let q = supabaseAdmin
    .from("orders")
    .select("id, store_id, buyer_id, created_at")
    .eq("status", "paid")
    .order("created_at", { ascending: true })
    .limit(SCAN);
  if (orderIds) q = q.in("id", orderIds);
  const { data: orders, error } = await q;
  if (error) throw new Error(`unsent orders: ${error.message}`);
  if (!orders?.length) return [];
  const ids = orders.map((o) => o.id);

  const [payments, events] = await Promise.all([
    supabaseAdmin
      .from("order_payments")
      .select("order_id, reference, confirmed_at")
      .in("order_id", ids)
      .eq("status", "confirmed"),
    supabaseAdmin
      .from("order_events")
      .select("order_id, kind, created_at")
      .in("order_id", ids)
      .in("kind", ["courier_cancelled", "extended", "refund_requested"])
      .order("created_at", { ascending: true }),
  ]);
  if (payments.error) throw new Error(`unsent orders: ${payments.error.message}`);
  if (events.error) throw new Error(`unsent orders: ${events.error.message}`);

  return orders.map((o) => {
    // The payment that made it paid, never a later delivery top-up.
    const paidAt =
      (payments.data ?? [])
        .filter((p) => p.order_id === o.id && !isTopUpReference(p.reference) && p.confirmed_at)
        .map((p) => p.confirmed_at as string)
        .sort()[0] ?? null;
    const evs = (events.data ?? [])
      .filter((e) => e.order_id === o.id)
      .map((e) => ({ kind: e.kind, at: e.created_at }));
    const since = waitingSince({ paidAt, createdAt: o.created_at, events: evs });
    return {
      id: o.id,
      storeId: o.store_id,
      buyerId: o.buyer_id,
      createdAt: o.created_at,
      since,
      requestedAt: refundRequestedAt(evs, since),
    };
  });
}

/* ---------- the daily cron ---------- */

/** Reminds sellers of paid orders on day 2 and day 4. Returns how many. */
export async function nudgeUnsentSellers(now = new Date()): Promise<number> {
  const rows = await loadUnsent();
  let sent = 0;
  for (const r of rows) {
    const days = nudgeDue(r.since, now);
    if (days === null) continue;
    await Promise.all([
      withTimeout(notifyUnsentReminder(r.id, days), 4000),
      withTimeout(emailSeller(r.id, { kind: "unsent", days }), 4000),
    ]);
    sent++;
  }
  return sent;
}

/* ---------- the order pages ---------- */

export type UnsentView = {
  since: string;
  days: number;
  /** When the buyer may ask for their money back. */
  requestFrom: string;
  canRequest: boolean;
  requestedAt: string | null;
};

/** For a paid order's buyer and seller pages; null when it isn't paid. */
export async function unsentView(orderId: string, now = new Date()): Promise<UnsentView | null> {
  const [r] = await loadUnsent([orderId]).catch(() => []);
  if (!r) return null;
  return {
    since: r.since,
    days: daysWaiting(r.since, now),
    requestFrom: buyerRequestFrom(r.since),
    canRequest: buyerCanRequest(r.since, !!r.requestedAt, now),
    requestedAt: r.requestedAt,
  };
}

/** The buyer asks for their money back. It refunds nothing: it puts the order
 *  at the top of staff's list and tells the seller. */
export async function requestUnsentRefund(
  orderId: string,
  note: string,
  now = new Date(),
): Promise<
  { ok: true; supportNotified: boolean } | { ok: false; status: 409 | 500; error: string }
> {
  const [r] = await loadUnsent([orderId]);
  if (!r) {
    return { ok: false, status: 409, error: "This order isn't waiting to be sent any more." };
  }
  if (r.requestedAt) return { ok: true, supportNotified: false };
  if (!buyerCanRequest(r.since, false, now)) {
    return {
      ok: false,
      status: 409,
      error: "You can ask for a refund once the seller has had 7 days to send it.",
    };
  }
  if (!(await recordOrderEvent(orderId, "refund_requested", note || null))) {
    return { ok: false, status: 500, error: "Couldn't send your request. Try again." };
  }
  await withTimeout(notifyRefundRequested(orderId));

  // Staff read support_messages by account; a guest's request reaches the
  // staff list (and the seller) only.
  let supportNotified = false;
  if (r.buyerId) {
    const { error } = await supabaseAdmin.from("support_messages").insert({
      user_id: r.buyerId,
      sender: "user",
      body: `Refund request for order ${orderRef(orderId)} (${orderId}): paid ${daysWaiting(r.since, now)} days ago and not sent yet.${note ? `\n\n${note}` : ""}`,
    });
    if (error) console.error("refund request: support message failed", orderId, error);
    supportNotified = !error;
  }
  return { ok: true, supportNotified };
}

/* ---------- staff ---------- */

export type StuckRow = {
  orderId: string;
  store: { id: string | null; name: string | null; handle: string | null };
  buyer: { name: string | null; email: string | null; guest: boolean };
  totalKobo: number;
  deliveryMethod: string;
  since: string;
  days: number;
  requestedAt: string | null;
  requestNote: string | null;
};

/** Staff's "Waiting to be sent": from day 5, or as soon as the buyer asks.
 *  Requests first, then longest waiting. */
export async function loadStuckOrders(now = new Date()): Promise<StuckRow[]> {
  const listed = (await loadUnsent()).filter((r) => onStaffList(r.since, !!r.requestedAt, now));
  if (listed.length === 0) return [];
  const ids = listed.map((r) => r.id);

  const { data: orders, error } = await supabaseAdmin
    .from("orders")
    .select("id, store_id, buyer_id, guest_email, ship_to, total_kobo, delivery_method")
    .in("id", ids);
  if (error) throw new Error(`stuck orders: ${error.message}`);
  const storeIds = [...new Set(listed.flatMap((r) => (r.storeId ? [r.storeId] : [])))];
  const buyerIds = [...new Set(listed.flatMap((r) => (r.buyerId ? [r.buyerId] : [])))];
  const [stores, profiles, notes] = await Promise.all([
    storeIds.length
      ? supabaseAdmin.from("stores").select("id, brand_name, store_username").in("id", storeIds)
      : Promise.resolve({
          data: [] as { id: string; brand_name: string | null; store_username: string | null }[],
        }),
    buyerIds.length
      ? supabaseAdmin
          .from("profiles")
          .select("id, display_name, personal_username, personal_email")
          .in("id", buyerIds)
      : Promise.resolve({
          data: [] as {
            id: string;
            display_name: string | null;
            personal_username: string | null;
            personal_email: string | null;
          }[],
        }),
    supabaseAdmin
      .from("order_events")
      .select("order_id, note, created_at")
      .in("order_id", ids)
      .eq("kind", "refund_requested")
      .order("created_at", { ascending: false }),
  ]);

  const rows = listed.map((r): StuckRow => {
    const o = (orders ?? []).find((x) => x.id === r.id);
    const store = (stores.data ?? []).find((s) => s.id === r.storeId);
    const profile = (profiles.data ?? []).find((p) => p.id === r.buyerId);
    const shipTo = (o?.ship_to ?? {}) as { name?: unknown };
    const note = r.requestedAt
      ? ((notes.data ?? []).find((n) => n.order_id === r.id)?.note ?? null)
      : null;
    return {
      orderId: r.id,
      store: {
        id: r.storeId,
        name: store?.brand_name ?? null,
        handle: store?.store_username ?? null,
      },
      buyer: {
        name:
          (typeof shipTo.name === "string" && shipTo.name) ||
          profile?.display_name ||
          profile?.personal_username ||
          null,
        email: o?.guest_email || profile?.personal_email || null,
        guest: !r.buyerId,
      },
      totalKobo: o?.total_kobo ?? 0,
      deliveryMethod: o?.delivery_method ?? "",
      since: r.since,
      days: daysWaiting(r.since, now),
      requestedAt: r.requestedAt,
      requestNote: note,
    };
  });
  return rows.sort((a, b) =>
    !!a.requestedAt !== !!b.requestedAt ? (a.requestedAt ? -1 : 1) : a.since.localeCompare(b.since),
  );
}

export const STAFF_REFUND_REASON = "The seller didn't send it in time, so Oakmonte refunded you.";

/** Refund buyer: the seller's decline, done by staff -- the order is claimed
 *  paid -> declined (compare-and-set, so a courier booking or the seller's own
 *  decline racing this can't both win), the units go back, the money goes back. */
export async function staffRefundUnsent(orderId: string): Promise<DeclineResult> {
  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select("store_id, status")
    .eq("id", orderId)
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: "Couldn't read the order. Try again." };
  if (!order?.store_id) return { ok: false, status: 404, error: "Not found" };
  return declineOrder({ orderId, storeId: order.store_id, reason: STAFF_REFUND_REASON });
}

/** Give seller more time: restarts the clock (reminders, staff list, the
 *  buyer's request) from now. Only while the order is still paid. */
export async function staffExtendUnsent(
  orderId: string,
  note: string,
): Promise<{ ok: true } | { ok: false; status: 404 | 409 | 500; error: string }> {
  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select("status")
    .eq("id", orderId)
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: "Couldn't read the order. Try again." };
  if (!order) return { ok: false, status: 404, error: "Not found" };
  if (order.status !== "paid") {
    return { ok: false, status: 409, error: `The order is ${order.status} now. Refresh.` };
  }
  if (!(await recordOrderEvent(orderId, "extended", note || "More time given by Oakmonte"))) {
    return { ok: false, status: 500, error: "Couldn't save that. Try again." };
  }
  return { ok: true };
}

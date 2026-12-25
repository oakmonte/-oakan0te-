import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { requireOrderStore } from "@/lib/server-auth";
import { listOrderEvents, loadOrderPayment } from "@/lib/order-events.server";
import { buildTimeline, isOrderId, refundStateFor } from "@/lib/order-status";
import { paystackConfigured } from "@/lib/paystack.server";
import { planRefund } from "@/lib/refunds.server";
import { loadTopUp } from "@/lib/delivery-topup.server";
import { isSelfDelivered } from "@/lib/self-delivery";
import { codeIsLive, ensureDeliveryCode, pickupForSeller } from "@/lib/delivery-code.server";
import { loadPayoutHold } from "@/lib/delivery-release.server";
import { visibleBooking } from "@/lib/booking-claim";
import { BANK_DISPUTE, openDispute } from "@/lib/disputes";
import { unsentView } from "@/lib/unsent-orders.server";

// One of the caller's own store's orders, with everything the seller's order
// screen shows: items, who it goes to, delivery, money, the timeline and which
// actions are still open. Only the store it belongs to can read it, so someone else's
// order is a 404 exactly like a made-up id.
const PRIVATE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

/** A report as the seller sees it: the buyer's own words, but not the notes
 *  for staff on a bank's dispute. */
function forSeller(report: { note: string | null; at: string } | null) {
  return report?.note?.startsWith(BANK_DISPUTE)
    ? { ...report, note: "The buyer's bank is disputing this payment. Oakmonte is handling it." }
    : report;
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: PRIVATE });
}

export const Route = createFileRoute("/api/store/orders/$orderId")({
  server: {
    handlers: {
      GET: async ({ request, params }: { request: Request; params: { orderId: string } }) => {
        const auth = await requireOrderStore(request, params.orderId);
        if (!auth.ok) return auth.response;
        if (!isOrderId(params.orderId)) return json({ error: "Not found" }, 404);

        const { data: order, error } = await supabaseAdmin
          .from("orders")
          .select(
            "id, buyer_id, status, items_total_kobo, delivery_fee_kobo, platform_fee_kobo, commission_credit_kobo, total_kobo, delivery_method, ship_to, courier_name, courier_service_code, courier_id, shipbubble_request_token, shipbubble_order_id, tracking_url, decline_reason, created_at, updated_at",
          )
          .eq("id", params.orderId)
          .eq("store_id", auth.value.storeId)
          .maybeSingle();
        if (error) {
          console.error("store order read failed", error);
          return json({ error: "Couldn't load this order" }, 500);
        }
        if (!order) return json({ error: "Not found" }, 404);

        const [
          { data: items },
          payment,
          events,
          { data: buyer },
          topUp,
          { data: selfRows },
          { data: sellerPart },
        ] = await Promise.all([
          supabaseAdmin
            .from("order_items")
            .select("id, title, variant_label, image_url, unit_price_kobo, quantity")
            .eq("order_id", order.id),
          loadOrderPayment(order.id),
          listOrderEvents(order.id),
          order.buyer_id
            ? supabaseAdmin
                .from("profiles")
                .select("personal_username")
                .eq("id", order.buyer_id)
                .maybeSingle()
            : Promise.resolve({ data: null }),
          loadTopUp(order.id),
          // The seller's own delivery on a mixed order (product-delivery.ts):
          // which pieces they take and their part of the fee.
          supabaseAdmin
            .from("order_items")
            .select("id")
            .eq("order_id", order.id)
            .eq("self_delivered", true),
          supabaseAdmin
            .from("orders")
            .select("seller_delivery_kobo")
            .eq("id", order.id)
            .maybeSingle(),
        ]);
        // The pickup PIN (never the buyer's code: that's theirs alone, and would
        // let a seller "deliver" what they never handed over), and where a
        // courier delivery's payout stands.
        const [code, hold, unsent] = await Promise.all([
          codeIsLive(order.status) ? ensureDeliveryCode(order.id) : Promise.resolve(null),
          loadPayoutHold({ ...order, events }),
          order.status === "paid" ? unsentView(order.id) : Promise.resolve(null),
        ]);
        const selfItemIds = new Set((selfRows ?? []).map((r) => r.id));
        const selfDelivered = isSelfDelivered(order.delivery_method);

        const shipTo = (order.ship_to ?? {}) as { name?: string; phone?: string; address?: string };
        const ownOrder = order.buyer_id === auth.value.user.id;
        // A courier booking left half-done by a crashed request reads as none.
        order.shipbubble_order_id = visibleBooking(order.shipbubble_order_id);
        const open = order.status === "paid" && !order.shipbubble_order_id;
        const hasCourier = Boolean(
          order.shipbubble_request_token && order.courier_service_code && order.courier_id,
        );
        const refundNote =
          [...events]
            .reverse()
            .find((e) => e.kind === "refund_manual" || e.kind === "refund_started")?.note ?? null;

        return json({
          id: order.id,
          // Which of the seller's stores it's for: the page switches to it.
          storeId: auth.value.storeId,
          status: order.status,
          createdAt: order.created_at,
          itemsKobo: order.items_total_kobo,
          deliveryKobo: order.delivery_fee_kobo,
          platformFeeKobo: order.platform_fee_kobo,
          commissionCreditKobo: order.commission_credit_kobo,
          totalKobo: order.total_kobo,
          deliveryMethod: order.delivery_method,
          shipTo: {
            name: shipTo.name ?? "",
            phone: shipTo.phone ?? "",
            address: shipTo.address ?? "",
          },
          courierName: order.courier_name,
          shipbubbleOrderId: order.shipbubble_order_id,
          trackingUrl: order.tracking_url,
          declineReason: order.decline_reason,
          // The seller's own test order: "Message buyer" would open a chat
          // with themselves.
          buyerUsername: ownOrder ? null : (buyer?.personal_username ?? null),
          ownOrder,
          isGuest: !order.buyer_id,
          payment: payment
            ? {
                method: payment.method,
                status: payment.status,
                amountKobo: payment.amount_kobo,
                confirmedAt: payment.confirmed_at,
              }
            : null,
          refund: refundStateFor(order.status, payment?.status ?? null),
          refundNote,
          timeline: buildTimeline({
            status: order.status,
            createdAt: order.created_at,
            updatedAt: order.updated_at,
            paidAt: payment?.confirmed_at ?? null,
            paymentStatus: payment?.status ?? null,
            events,
          }),
          items: (items ?? []).map(({ id, ...item }) => ({
            ...item,
            selfDelivered: selfItemIds.has(id),
          })),
          sellerDeliveryKobo:
            (sellerPart as { seller_delivery_kobo?: number } | null)?.seller_delivery_kobo ?? 0,
          selfDelivered,
          // Extra delivery money asked of the buyer after checkout, if any.
          deliveryTopUp: topUp,
          canShip: open && hasCourier && !selfDelivered,
          // Always open while it's waiting: no courier quote needed.
          canDeliverMyself: open,
          // One ask per order, and only before it's sent.
          canRequestFee: open && !topUp,
          // Without courier details it can still be delivered by hand or
          // turned down; it just can't be booked from here.
          shipBlockedReason:
            open && !hasCourier && !selfDelivered
              ? "This order has no courier quote, so deliver it yourself or decline it."
              : null,
          canDecline: open,
          // How a decline would return the money, so the confirm sheet can say
          // so before the seller commits rather than after.
          declineRefund: open ? planRefund(payment, paystackConfigured()).kind : null,
          riderNeeded: !!code && !code.confirmed_at,
          // The 6-digit PIN the seller hands whoever delivers it, with the
          // parcel, until a rider has entered it.
          pickup: pickupForSeller(code, order),
          payoutHold: hold.held
            ? { reportUntil: hold.reportUntil, dispute: forSeller(hold.dispute) }
            : // A report on an order that isn't delivered yet.
              (order.status === "shipped" || order.status === "paid") && openDispute(events)
              ? { reportUntil: null, dispute: forSeller(openDispute(events)) }
              : null,
          // Paid and not sent yet: how long the buyer has waited, and whether
          // they've asked Oakmonte for their money back (unsent-orders.ts).
          unsent: unsent
            ? { days: unsent.days, refundRequested: unsent.requestedAt !== null }
            : null,
        });
      },
    },
  },
});

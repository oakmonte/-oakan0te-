import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { requireOrderStore } from "@/lib/server-auth";
import { requoteCourierForOrder, shipbubble, ShippingError } from "@/lib/shipping.server";
import { pickRebookCourier } from "@/lib/rebook-courier";
import { courierInstructions, riderPage } from "@/lib/delivery-code";
import { recordOrderEvent } from "@/lib/order-events.server";
import { withTimeout } from "@/lib/push.server";
import { tellBuyer } from "@/lib/notices.server";
import { isSelfDelivered, SELF_DELIVERY_METHOD } from "@/lib/self-delivery";
import {
  bookingClaim,
  CLAIM_PREFIX,
  CLAIM_TTL_MS,
  isStaleClaim,
  labelOutcomeUnknown,
  unconfirmedBooking,
} from "@/lib/booking-claim";

// Books the courier for a paid order, from Oakmonte's Shipbubble wallet. Only
// the owning store can do it, only while the order is paid and not yet booked,
// and the booking details are the ones saved on the order at checkout.
const PRIVATE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

export const Route = createFileRoute("/api/store/orders/$orderId/ship")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { orderId: string } }) => {
        const auth = await requireOrderStore(request, params.orderId);
        if (!auth.ok) return auth.response;

        const { data: order } = await supabaseAdmin
          .from("orders")
          .select(
            "id, status, store_id, delivery_method, shipbubble_request_token, courier_service_code, courier_id, courier_name, shipbubble_order_id, ship_to, seller_delivery_kobo, delivery_fee_kobo",
          )
          .eq("id", params.orderId)
          .eq("store_id", auth.value.storeId)
          .maybeSingle();
        // Someone else's order looks exactly like one that doesn't exist.
        if (!order) return Response.json({ error: "Not found" }, { status: 404 });
        if (
          order.status !== "paid" ||
          (order.shipbubble_order_id && !isStaleClaim(order.shipbubble_order_id))
        ) {
          return Response.json(
            { error: "This order isn't waiting to be shipped." },
            { status: 409, headers: PRIVATE },
          );
        }
        // The seller chose to deliver it themselves (and may have asked the
        // buyer for more); a courier now would deliver it twice.
        if (isSelfDelivered(order.delivery_method)) {
          return Response.json(
            { error: "You're delivering this one yourself." },
            { status: 409, headers: PRIVATE },
          );
        }
        if (!order.shipbubble_request_token || !order.courier_service_code || !order.courier_id) {
          return Response.json({ error: "This order has no courier on it." }, { status: 422 });
        }

        // Claim the order before buying anything (booking-claim.ts): a double
        // tap or a second device finds it taken and buys no second label.
        const claim = bookingClaim();
        const staleBefore = `${CLAIM_PREFIX}${Date.now() - CLAIM_TTL_MS}`;
        const { data: claimed, error: claimErr } = await supabaseAdmin
          .from("orders")
          .update({ shipbubble_order_id: claim })
          .eq("id", order.id)
          .eq("status", "paid")
          .neq("delivery_method", SELF_DELIVERY_METHOD)
          .or(
            `shipbubble_order_id.is.null,and(shipbubble_order_id.like.${CLAIM_PREFIX}*,shipbubble_order_id.lt.${staleBefore})`,
          )
          .select("id");
        if (claimErr) {
          console.error("ship order: claim failed", order.id, claimErr);
          return Response.json(
            { error: "Couldn't book the courier. Try again." },
            { status: 500, headers: PRIVATE },
          );
        }
        if (!claimed?.length) {
          return Response.json(
            { error: "This order is already being booked. Refresh in a moment." },
            { status: 409, headers: PRIVATE },
          );
        }
        // Swaps our claim for a marker that never goes stale (booking-claim.ts).
        const markUnconfirmed = async (detail: string | number) => {
          const { error } = await supabaseAdmin
            .from("orders")
            .update({ shipbubble_order_id: unconfirmedBooking(detail) })
            .eq("id", order.id)
            .eq("shipbubble_order_id", claim);
          if (error) console.error("ship order: couldn't mark unconfirmed", order.id, error);
          console.error("COURIER BOOKING UNCONFIRMED -- check Shipbubble", order.id, detail);
        };
        // Gives the claim back so the seller can try again; only ours.
        const release = () =>
          supabaseAdmin
            .from("orders")
            .update({ shipbubble_order_id: null })
            .eq("id", order.id)
            .eq("shipbubble_order_id", claim);

        type Attempt =
          | { kind: "bought"; label: Record<string, unknown> }
          | { kind: "refused"; message: string }
          | { kind: "unknown" };
        const buy = async (
          token: string,
          serviceCode: string,
          courierId: string,
        ): Promise<Attempt> => {
          try {
            const label = await shipbubble("/shipping/labels", {
              method: "POST",
              body: JSON.stringify({
                request_token: token,
                service_code: serviceCode,
                courier_id: courierId,
              }),
            });
            return { kind: "bought", label };
          } catch (err) {
            console.error("ship order failed", err);
            const upstream = err instanceof ShippingError ? err.upstreamStatus : undefined;
            // A timeout, a dropped connection or a Shipbubble 5xx: the label
            // may have been bought.
            if (labelOutcomeUnknown(upstream)) return { kind: "unknown" };
            return { kind: "refused", message: err instanceof Error ? err.message : String(err) };
          }
        };
        const unconfirmedReply = () =>
          Response.json(
            {
              error:
                "We couldn't confirm the courier booking. Don't book again: Oakmonte will check it and update this order.",
            },
            { status: 502, headers: PRIVATE },
          );

        let attempt = await buy(
          order.shipbubble_request_token,
          order.courier_service_code,
          order.courier_id,
        );

        // A clear refusal is most often the checkout quote expiring (sellers
        // book days later). Quote again from what the order recorded and book
        // within what the buyer paid for delivery -- never more, or the
        // wallet makes up the difference.
        if (attempt.kind === "refused") {
          let fresh: Awaited<ReturnType<typeof requoteCourierForOrder>> | null = null;
          try {
            fresh = await requoteCourierForOrder({
              ...order,
              store_id: auth.value.storeId,
              deliveryInstructions: courierInstructions(riderPage(new URL(request.url).origin)),
            });
          } catch (err) {
            console.error("ship order: re-quote failed", order.id, err);
          }
          const pick = fresh
            ? pickRebookCourier(
                fresh.couriers,
                { serviceCode: order.courier_service_code, courierId: order.courier_id },
                order.delivery_fee_kobo,
              )
            : null;
          if (fresh && !pick) {
            await release();
            return Response.json(
              {
                error:
                  'Couriers now charge more for this delivery than the buyer paid. Tap "Deliver it myself", or decline the order to refund the buyer.',
                code: "courier_price_up",
              },
              { status: 409, headers: PRIVATE },
            );
          }
          if (fresh && pick) {
            // Kept on the order (still under our claim), so the record says
            // which courier and quote the label came from.
            await supabaseAdmin
              .from("orders")
              .update({
                shipbubble_request_token: fresh.requestToken,
                courier_service_code: pick.serviceCode,
                courier_id: pick.courierId,
                courier_name: pick.name,
              })
              .eq("id", order.id)
              .eq("shipbubble_order_id", claim);
            attempt = await buy(fresh.requestToken, pick.serviceCode, pick.courierId);
          }
        }

        if (attempt.kind === "unknown") {
          // Hold the order as unconfirmed (never stale) rather than let a
          // retry buy a second label.
          await markUnconfirmed(Date.now());
          return unconfirmedReply();
        }
        if (attempt.kind === "refused") {
          await release();
          return Response.json(
            {
              error:
                "Couldn't book the courier. The shipping wallet may need topping up -- try again later, or deliver it yourself.",
            },
            { status: 502, headers: PRIVATE },
          );
        }
        const label = attempt.label;

        const labelId =
          typeof label.order_id === "string" || typeof label.order_id === "number"
            ? String(label.order_id).trim()
            : "";
        if (!labelId) {
          // Bought (probably) but with no id to track or match webhooks by.
          await markUnconfirmed("no-id");
          return Response.json(
            {
              error:
                "The courier was booked, but Shipbubble didn't send its reference. Don't book again: Oakmonte will check it.",
            },
            { status: 502, headers: PRIVATE },
          );
        }

        try {
          const { data: shipped, error } = await supabaseAdmin
            .from("orders")
            .update({
              status: "shipped",
              shipbubble_order_id: labelId,
              tracking_url: typeof label.tracking_url === "string" ? label.tracking_url : null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", order.id)
            .eq("status", "paid")
            // Still our claim: nothing else could decline it, switch it to
            // self-delivery or book it while the label was being bought.
            .eq("shipbubble_order_id", claim)
            .select("id");
          if (error) throw error;
          if (shipped?.length) {
            // Kept separately because updated_at moves on again at delivery;
            // this is the only record of when it shipped.
            await recordOrderEvent(order.id, "shipped", labelId);
            await withTimeout(tellBuyer(order.id, "booked"));
          } else {
            // Only a claim gone stale mid-purchase gets here (the label took
            // over CLAIM_TTL_MS). The courier is booked and paid for: staff
            // must match it up by hand.
            console.error(
              "courier booked but the order's claim was lost",
              order.id,
              label.order_id,
            );
          }
          return Response.json({ ok: true }, { headers: PRIVATE });
        } catch (err) {
          // The label is bought; only saving it failed. Keep the claim so
          // nobody books a second one, and say so.
          console.error("ship order: label bought but not saved", order.id, labelId, err);
          // The booking claim would go stale and let a second label be
          // bought: pin it with the label's id (best effort -- the database
          // just failed once).
          await markUnconfirmed(labelId);
          return Response.json(
            {
              error:
                "The courier was booked, but we couldn't save it. Don't book again; contact Oakmonte.",
            },
            { status: 500, headers: PRIVATE },
          );
        }
      },
    },
  },
});

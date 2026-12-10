import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { requireOwnStore } from "@/lib/server-auth";
import { shipbubble } from "@/lib/shipping.server";
import { recordOrderEvent } from "@/lib/order-events.server";
import { isSelfDelivered, SELF_DELIVERY_METHOD } from "@/lib/self-delivery";
import { bookingClaim, CLAIM_PREFIX, CLAIM_TTL_MS, isStaleClaim } from "@/lib/booking-claim";

// Books the courier for a paid order, from Oakmonte's Shipbubble wallet. Only
// the owning store can do it, only while the order is paid and not yet booked,
// and the booking details are the ones saved on the order at checkout.
const PRIVATE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

export const Route = createFileRoute("/api/store/orders/$orderId/ship")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { orderId: string } }) => {
        const auth = await requireOwnStore(request);
        if (!auth.ok) return auth.response;

        const { data: order } = await supabaseAdmin
          .from("orders")
          .select(
            "id, status, store_id, delivery_method, shipbubble_request_token, courier_service_code, courier_id, shipbubble_order_id",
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
        // Gives the claim back so the seller can try again; only ours.
        const release = () =>
          supabaseAdmin
            .from("orders")
            .update({ shipbubble_order_id: null })
            .eq("id", order.id)
            .eq("shipbubble_order_id", claim);

        let label: Record<string, unknown>;
        try {
          label = await shipbubble("/shipping/labels", {
            method: "POST",
            body: JSON.stringify({
              request_token: order.shipbubble_request_token,
              service_code: order.courier_service_code,
              courier_id: order.courier_id,
            }),
          });
        } catch (err) {
          console.error("ship order failed", err);
          await release();
          return Response.json(
            {
              error:
                "Couldn't book the courier. The delivery quote may have expired or the shipping wallet needs topping up.",
            },
            { status: 502, headers: PRIVATE },
          );
        }

        try {
          const { data: shipped, error } = await supabaseAdmin
            .from("orders")
            .update({
              status: "shipped",
              shipbubble_order_id: String(label.order_id ?? ""),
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
            await recordOrderEvent(order.id, "shipped", String(label.order_id ?? "") || null);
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
          console.error("ship order: label bought but not saved", order.id, label.order_id, err);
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

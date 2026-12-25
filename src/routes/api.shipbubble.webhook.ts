import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { verifyShipbubbleSignature } from "@/lib/paystack.server";
import { markCollected, markCourierCancelled, markDelivered } from "@/lib/delivery-release.server";
import { tellBuyer } from "@/lib/notices.server";
import { withTimeout } from "@/lib/push.server";
import { isCollected, readShipbubbleEvent } from "@/lib/shipbubble-event";

// Shipbubble tells us when a shipment moves. Trusted only after its HMAC-SHA512
// signature (keyed with our API key) checks out. Oakmonte holds the money until
// delivery (delivery-release.server.ts), and the courier's statuses move it:
//   picked_up / in_transit -- collected: starts the auto-release clock;
//   completed              -- delivered. If the rider entered the buyer's code
//                             it's already delivered and paid; if not, the
//                             payout waits 48 hours for the buyer to report a
//                             problem (delivery-code.ts);
//   cancelled              -- back to paid, money still held, seller told.
// Read through readShipbubbleEvent: the payload's shape isn't the one we first
// assumed (see shipbubble-event.ts). Every action is idempotent, since
// Shipbubble retries a webhook up to five times.
export const Route = createFileRoute("/api/shipbubble/webhook")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const key = process.env.SHIPBUBBLE_API_KEY ?? "";
        const raw = await request.text();
        if (!verifyShipbubbleSignature(raw, request.headers.get("x-ship-signature"), key)) {
          return new Response("Invalid signature", { status: 401 });
        }

        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          return new Response("Bad payload", { status: 400 });
        }

        const { event, orderId: shipbubbleOrderId, status } = readShipbubbleEvent(body);
        if (shipbubbleOrderId && status) {
          if (isCollected(status)) {
            await markCollected(shipbubbleOrderId);
          } else if (status === "cancelled") {
            await markCourierCancelled(shipbubbleOrderId);
          } else if (status === "completed") {
            // Delivered means collected too, if that webhook never came: a
            // mixed order below waits, and its clock needs a pickup to run.
            await markCollected(shipbubbleOrderId);
            // markDelivered only acts on the call that actually moves
            // shipped -> delivered, so a repeated webhook does nothing.
            const { data: shipped } = await supabaseAdmin
              .from("orders")
              .select("id")
              .eq("shipbubble_order_id", shipbubbleOrderId)
              .eq("status", "shipped");
            for (const o of shipped ?? []) {
              // A mixed order (product-delivery.ts): the courier only carried
              // part of it. Its "completed" says nothing about the pieces the
              // seller takes by hand, so it doesn't release the money; the
              // buyer's code or "I've received it" does, or staff.
              const { data: handDelivered } = await supabaseAdmin
                .from("order_items")
                .select("id")
                .eq("order_id", o.id)
                .eq("self_delivered", true)
                .limit(1);
              if (handDelivered?.length) {
                console.log("courier part delivered; waiting on the seller's pieces", o.id);
                continue;
              }
              // Nobody entered the buyer's code: held for the report window,
              // then paid by the cron (payDueDeliveries). The buyer hears, so
              // the window means something.
              const moved = await markDelivered(o.id, "Delivered by the courier", {
                pay: false,
                deliveryConfirmed: true,
              });
              if (moved) await withTimeout(tellBuyer(o.id, "arrived"));
            }
          }
        }
        console.log("shipbubble", event || "(no event)", shipbubbleOrderId, status);
        return new Response("ok", { status: 200 });
      },
    },
  },
});

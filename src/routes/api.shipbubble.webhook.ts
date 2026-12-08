import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { verifyShipbubbleSignature } from "@/lib/paystack.server";
import { markDelivered } from "@/lib/delivery-release.server";
import { untypedTable } from "@/lib/integrations/my-supabase/untyped";

// Shipbubble tells us when a shipment moves. Trusted only after its HMAC-SHA512
// signature (keyed with our API key) checks out. A completed shipment marks the
// order delivered and releases the seller's payout (Oakmonte holds the money
// until then); everything else is acknowledged and ignored for now.
export const Route = createFileRoute("/api/shipbubble/webhook")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const key = process.env.SHIPBUBBLE_API_KEY ?? "";
        const raw = await request.text();
        if (!verifyShipbubbleSignature(raw, request.headers.get("x-ship-signature"), key)) {
          return new Response("Invalid signature", { status: 401 });
        }

        let event: { event?: string; data?: Record<string, unknown> };
        try {
          event = JSON.parse(raw);
        } catch {
          return new Response("Bad payload", { status: 400 });
        }

        const data = event.data ?? {};
        const shipbubbleOrderId = String(data.order_id ?? "");
        const status = String(data.status ?? "");
        if (event.event === "shipment.status.changed" && shipbubbleOrderId) {
          if (status === "completed") {
            // markDelivered only pays on the call that actually moves
            // shipped -> delivered, so a repeated webhook can't pay twice.
            const { data: shipped } = await supabaseAdmin
              .from("orders")
              .select("id")
              .eq("shipbubble_order_id", shipbubbleOrderId)
              .eq("status", "shipped");
            for (const o of shipped ?? []) {
              // A mixed order (product-delivery.ts): the courier only carried
              // part of it. Its "completed" says nothing about the pieces the
              // seller takes by hand, so it doesn't release the money; the
              // buyer's "I've received it" or the auto-release does.
              const { data: handDelivered } = await untypedTable(supabaseAdmin, "order_items")
                .select("id")
                .eq("order_id", o.id)
                .eq("self_delivered", true)
                .limit(1);
              if (handDelivered?.length) {
                console.log("courier part delivered; waiting on the seller's pieces", o.id);
                continue;
              }
              await markDelivered(o.id, "Delivered by the courier");
            }
          }
          console.log("shipbubble status", shipbubbleOrderId, status);
        }
        return new Response("ok", { status: 200 });
      },
    },
  },
});

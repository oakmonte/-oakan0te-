import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { getRequestUser } from "@/lib/server-auth";
import { isOrderId } from "@/lib/order-status";
import { markDelivered, releaseHeldPayout } from "@/lib/delivery-release.server";

// The buyer's "I've received it": marks a shipped order delivered, which
// releases the seller's payout (delivery-release.server.ts). On an order the
// courier already delivered, whose payout is held for the buyer's report
// window, it's "Everything's fine": pays the seller now -- even after a problem
// report, since it's the buyer taking it back. Same access rule
// as the order page -- the signed-in buyer, or a guest holding the order's
// guest_token -- and anyone else gets a 404, never a 403, so ids can't be probed.
const NO_STORE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export const Route = createFileRoute("/api/orders/$orderId/received")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { orderId: string } }) => {
        if (!isOrderId(params.orderId)) return json({ error: "Not found" }, 404);
        const token = new URL(request.url).searchParams.get("t");
        const user = await getRequestUser(request);

        const { data: order } = await supabaseAdmin
          .from("orders")
          .select("id, buyer_id, guest_token, status")
          .eq("id", params.orderId)
          .maybeSingle();
        const isOwner = !!order && !!user && order.buyer_id === user.id;
        const hasToken = !!order && !!token && token === order.guest_token;
        if (!order || (!isOwner && !hasToken)) return json({ error: "Not found" }, 404);

        if (order.status === "delivered") {
          const release = await releaseHeldPayout(order.id, "Confirmed by the buyer");
          if (release.state === "bank") {
            return json(
              {
                error:
                  "Your bank is looking into this payment, so Oakmonte has to settle it. Message us from Messages.",
              },
              409,
            );
          }
          if (release.state === "failed") {
            return json({ error: "Couldn't update this order. Try again." }, 500);
          }
          // Paid now, paid before, or settled and paid by the next daily run.
          return json({ ok: true });
        }
        // Declined, or cancelled with a refund (a staff-settled dispute):
        // nothing to release, and payOutOrder would refuse it anyway.
        if (order.status === "declined" || order.status === "cancelled") {
          return json({ error: "This order is closed." }, 409);
        }
        if (order.status !== "shipped") {
          return json({ error: "This order hasn't been sent yet." }, 409);
        }
        const done = await markDelivered(order.id, "Confirmed by the buyer", {
          deliveryConfirmed: true,
        });
        return done ? json({ ok: true }) : json({ error: "Couldn't update this order." }, 409);
      },
    },
  },
});

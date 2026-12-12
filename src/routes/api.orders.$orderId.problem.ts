import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { getRequestUser } from "@/lib/server-auth";
import { isOrderId, orderRef } from "@/lib/order-status";
import { listOrderEvents, recordOrderEvent } from "@/lib/order-events.server";
import { loadPayoutHold } from "@/lib/delivery-release.server";
import { notifyProblemReported, withTimeout } from "@/lib/push.server";
import { isSelfDelivered } from "@/lib/self-delivery";
import { openDispute } from "@/lib/disputes";

// The buyer's "Report a problem", in the window after a courier delivery that
// no code confirmed (delivery-code.ts), or while a seller-delivered order is
// on its way (it would otherwise auto-release AUTO_RELEASE_DAYS after the
// seller marked it sent; a report stops that, releaseOverdueOrders). The "disputed" event is the hold: the
// cron won't pay a disputed order (releaseHeldPayouts), so if it can't be
// written the report fails rather than looking sent. The seller hears by push;
// a buyer with an account also lands in Oakmonte's support inbox, with the
// order's number. Same access rule as the order page -- the signed-in buyer, or
// a guest holding the order's guest_token -- and anyone else gets a 404.
const NO_STORE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export const Route = createFileRoute("/api/orders/$orderId/problem")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { orderId: string } }) => {
        if (!isOrderId(params.orderId)) return json({ error: "Not found" }, 404);
        const token = new URL(request.url).searchParams.get("t");
        const user = await getRequestUser(request);
        const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
        const text = typeof body?.text === "string" ? body.text.trim().slice(0, 1000) : "";
        if (text.length < 3) return json({ error: "Tell us what's wrong." }, 400);

        const { data: order } = await supabaseAdmin
          .from("orders")
          .select("id, buyer_id, guest_token, status, delivery_method, updated_at")
          .eq("id", params.orderId)
          .maybeSingle();
        const isOwner = !!order && !!user && order.buyer_id === user.id;
        const hasToken = !!order && !!token && token === order.guest_token;
        if (!order || (!isOwner && !hasToken)) return json({ error: "Not found" }, 404);

        const events = await listOrderEvents(order.id);
        // On its way, by the seller or a courier: a report holds the payout
        // (releaseOverdueOrders checks every shipped order for one). Before,
        // a courier parcel lost after collection paid out by the clock with
        // no way for the buyer to stop it.
        const onWay = order.status === "shipped";
        const selfOnWay = onWay && isSelfDelivered(order.delivery_method);
        const hold = await loadPayoutHold({ ...order, events });
        if (onWay ? openDispute(events) : hold.dispute) return json({ ok: true });
        if (
          !onWay &&
          (!hold.held || !hold.reportUntil || Date.now() >= new Date(hold.reportUntil).getTime())
        ) {
          return json(
            {
              error:
                "This order can't be reported here any more. Message the seller, or Oakmonte from Messages.",
            },
            409,
          );
        }

        if (!(await recordOrderEvent(order.id, "disputed", text))) {
          return json({ error: "Couldn't send your report. Try again." }, 500);
        }
        await withTimeout(notifyProblemReported(order.id));

        // Staff read support_messages by account; a guest has none, so their
        // report reaches the seller and the /staff/disputes list only.
        let supportNotified = false;
        if (order.buyer_id) {
          const { error } = await supabaseAdmin.from("support_messages").insert({
            user_id: order.buyer_id,
            sender: "user",
            body: `Problem with order ${orderRef(order.id)} (${order.id}), ${selfOnWay ? "being delivered by the seller" : onWay ? "on its way with the courier" : "delivered by the courier"}:\n\n${text}`,
          });
          if (error) console.error("problem report: support message failed", order.id, error);
          supportNotified = !error;
        }
        return json({ ok: true, supportNotified });
      },
    },
  },
});

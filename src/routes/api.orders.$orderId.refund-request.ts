import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { getRequestUser } from "@/lib/server-auth";
import { isOrderId } from "@/lib/order-status";
import { requestUnsentRefund } from "@/lib/unsent-orders.server";

// The buyer's "Ask for a refund" on a paid order the seller hasn't sent in 7
// days (unsent-orders.ts). It refunds nothing: Oakmonte decides, and the
// request puts the order at the top of the staff list. Same access rule as the
// order page -- the signed-in buyer, or a guest holding the order's
// guest_token -- and anyone else gets a 404.
const NO_STORE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export const Route = createFileRoute("/api/orders/$orderId/refund-request")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { orderId: string } }) => {
        if (!isOrderId(params.orderId)) return json({ error: "Not found" }, 404);
        const token = new URL(request.url).searchParams.get("t");
        const user = await getRequestUser(request);
        const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
        const text = typeof body?.text === "string" ? body.text.trim().slice(0, 1000) : "";

        const { data: order } = await supabaseAdmin
          .from("orders")
          .select("id, buyer_id, guest_token")
          .eq("id", params.orderId)
          .maybeSingle();
        const isOwner = !!order && !!user && order.buyer_id === user.id;
        const hasToken = !!order && !!token && token === order.guest_token;
        if (!order || (!isOwner && !hasToken)) return json({ error: "Not found" }, 404);

        const result = await requestUnsentRefund(order.id, text);
        if (!result.ok) return json({ error: result.error }, result.status);
        return json(result);
      },
    },
  },
});

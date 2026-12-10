import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { requireOwnStore } from "@/lib/server-auth";
import { isOrderId } from "@/lib/order-status";
import { readCodeInput } from "@/lib/delivery-code";
import { sellerConfirm } from "@/lib/delivery-code.server";

// A seller handing an order over in person types the buyer's 6-digit code
// here, on their own order page, instead of on the rider page (which only
// checks orders a phone collected with the pickup PIN; delivery-code.ts).
// Only the owning store; another store's order is a 404, like a made-up id.
const PRIVATE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: PRIVATE });
}

export const Route = createFileRoute("/api/store/orders/$orderId/confirm-code")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { orderId: string } }) => {
        const auth = await requireOwnStore(request);
        if (!auth.ok) {
          if (auth.response.status === 403) return json({ error: "Not found" }, 404);
          return auth.response;
        }
        if (!isOrderId(params.orderId)) return json({ error: "Not found" }, 404);
        const { data: order } = await supabaseAdmin
          .from("orders")
          .select("id")
          .eq("id", params.orderId)
          .eq("store_id", auth.value.storeId)
          .maybeSingle();
        if (!order) return json({ error: "Not found" }, 404);

        const body = (await request.json().catch(() => null)) as { code?: unknown } | null;
        const result = await sellerConfirm(order.id, readCodeInput(body?.code));
        if (result.ok) return json({ ok: true });
        const status = result.state === "limited" ? 429 : result.state === "busy" ? 503 : 409;
        return json(
          {
            ok: false,
            state: result.state,
            triesLeft: "triesLeft" in result ? result.triesLeft : null,
          },
          status,
        );
      },
    },
  },
});

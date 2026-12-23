import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { requireOwnStore, requireStoreOwner } from "@/lib/server-auth";
import { SALE_STATUSES } from "@/lib/sales-summary";
import { summariseEarnings } from "@/lib/earnings";

// The Finance page's money: total revenue, what reached the seller's bank,
// and the next payout (lib/earnings.ts says what each counts). ?storeId= picks
// which of the caller's stores; it is checked against their own stores.
const PRIVATE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

export const Route = createFileRoute("/api/store/earnings")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const storeId = new URL(request.url).searchParams.get("storeId");
        const auth = storeId
          ? await requireStoreOwner(request, storeId)
          : await requireOwnStore(request);
        if (!auth.ok) return auth.response;
        const store = auth.value.storeId;

        const [orders, ledger] = await Promise.all([
          supabaseAdmin
            .from("orders")
            .select(
              "status, created_at, items_total_kobo, delivery_fee_kobo, delivery_method, seller_delivery_kobo, commission_credit_kobo",
            )
            .eq("store_id", store)
            .in("status", [...SALE_STATUSES])
            .limit(20_000),
          supabaseAdmin
            .from("payout_ledger")
            .select("status, amount_kobo")
            .eq("store_id", store)
            .eq("kind", "seller")
            .limit(20_000),
        ]);
        if (orders.error || ledger.error) {
          console.error("store earnings failed", orders.error ?? ledger.error);
          return Response.json({ error: "Couldn't load your earnings" }, { status: 500 });
        }

        return Response.json(summariseEarnings(orders.data ?? [], ledger.data ?? []), {
          headers: PRIVATE,
        });
      },
    },
  },
});

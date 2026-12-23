import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { requireOwnStore, requireStoreOwner } from "@/lib/server-auth";
import { SALE_STATUSES, summariseSales } from "@/lib/sales-summary";
import { sellerDeliveryByOrder } from "@/lib/seller-delivery.server";

// The seller dashboard's sales: an all-time total and the last 90 days, day by
// day (lib/sales-summary.ts says what counts). ?storeId= picks which of the
// caller's stores; it is checked against their own stores, never trusted.
const PRIVATE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;
const DAYS = 90;

export const Route = createFileRoute("/api/store/sales")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const storeId = new URL(request.url).searchParams.get("storeId");
        const auth = storeId
          ? await requireStoreOwner(request, storeId)
          : await requireOwnStore(request);
        if (!auth.ok) return auth.response;

        const { data, error } = await supabaseAdmin
          .from("orders")
          .select(
            "id, created_at, items_total_kobo, delivery_fee_kobo, delivery_method, commission_credit_kobo",
          )
          .eq("store_id", auth.value.storeId)
          .in("status", [...SALE_STATUSES])
          .order("created_at", { ascending: false })
          .limit(20_000);
        if (error) {
          console.error("store sales failed", error);
          return Response.json({ error: "Couldn't load sales" }, { status: 500 });
        }
        let sellerDelivery: Map<string, number>;
        try {
          sellerDelivery = await sellerDeliveryByOrder(auth.value.storeId);
        } catch (err) {
          console.error("store sales: seller delivery read failed", err);
          return Response.json({ error: "Couldn't load sales" }, { status: 500 });
        }
        const orders = (data ?? []).map((o) => ({
          ...o,
          seller_delivery_kobo: sellerDelivery.get(o.id) ?? 0,
        }));
        return Response.json(summariseSales(orders, DAYS), { headers: PRIVATE });
      },
    },
  },
});

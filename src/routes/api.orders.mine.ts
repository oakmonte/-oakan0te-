import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { getRequestUser } from "@/lib/server-auth";
import { loadPaymentStatuses } from "@/lib/order-events.server";
import { parseBefore, refundStateFor } from "@/lib/order-status";
import { codeIsLive, ensureDeliveryCode } from "@/lib/delivery-code.server";

// The signed-in buyer's own orders, newest first (?before= for the next page).
// buyer_id comes from the validated session, never the request. Guest orders
// (buyer_id null) never appear here: a guest reaches theirs only through the
// link they were given at checkout.
const NO_STORE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;
const PAGE = 20;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export const Route = createFileRoute("/api/orders/mine")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const user = await getRequestUser(request);
        if (!user) return json({ error: "Not signed in" }, 401);
        const url = new URL(request.url);
        const before = parseBefore(url.searchParams.get("before"));
        // ?storeId= narrows it to one store: a storefront's Messages -> Orders.
        const storeId = url.searchParams.get("storeId");
        if (storeId && !/^[0-9a-f-]{36}$/i.test(storeId))
          return json({ error: "Bad storeId" }, 400);

        let query = supabaseAdmin
          .from("orders")
          .select("id, status, total_kobo, store_id, created_at, guest_token")
          .eq("buyer_id", user.id)
          .order("created_at", { ascending: false })
          .limit(PAGE);
        if (before) query = query.lt("created_at", before);
        if (storeId) query = query.eq("store_id", storeId);
        const { data: orders, error } = await query;
        if (error) {
          console.error("my orders list failed", error);
          return json({ error: "Couldn't load your orders" }, 500);
        }

        const rows = orders ?? [];
        const ids = rows.map((o) => o.id);
        // A deleted store leaves its orders with no store (migration 20261204120000).
        const storeIds = [
          ...new Set(rows.map((o) => o.store_id).filter((id): id is string => !!id)),
        ];
        const [{ data: items }, { data: stores }, payments, codes] = await Promise.all([
          ids.length
            ? supabaseAdmin
                .from("order_items")
                .select("order_id, title, variant_label, image_url, quantity")
                .in("order_id", ids)
            : Promise.resolve({ data: [] as never[] }),
          storeIds.length
            ? supabaseAdmin.from("stores").select("id, brand_name").in("id", storeIds)
            : Promise.resolve({ data: [] as never[] }),
          loadPaymentStatuses(ids),
          // The buyer's delivery code on every order still on its way, so
          // Messages -> Orders has it to hand at the door. Few at once: only
          // paid and shipped orders, a page at a time.
          Promise.all(
            rows
              .filter((o) => codeIsLive(o.status))
              .map(async (o) => [o.id, await ensureDeliveryCode(o.id)] as const),
          ),
        ]);
        const codeFor = new Map(
          codes.map(([id, row]) => [id, row && !row.confirmed_at ? row.code : null]),
        );

        return json({
          orders: rows.map((o) => {
            const own = (items ?? []).filter((i) => i.order_id === o.id);
            return {
              id: o.id,
              // The order's own link token. It is the caller's own order;
              // an anonymous buyer's order page needs it to open (their
              // session isn't the app's), as a guest's does.
              token: o.guest_token,
              status: o.status,
              totalKobo: o.total_kobo,
              createdAt: o.created_at,
              storeName: (stores ?? []).find((s) => s.id === o.store_id)?.brand_name ?? null,
              // Different pieces, not units: two of one shirt is one line
              // ("+ 1 more" read as a second piece).
              itemCount: own.length,
              firstItem: own[0]
                ? {
                    title: own[0].title,
                    variantLabel: own[0].variant_label,
                    imageUrl: own[0].image_url,
                  }
                : null,
              refund: refundStateFor(o.status, payments.get(o.id) ?? null),
              deliveryCode: codeFor.get(o.id) ?? null,
            };
          }),
          nextBefore: rows.length === PAGE ? rows[rows.length - 1].created_at : null,
        });
      },
    },
  },
});

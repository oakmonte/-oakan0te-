import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { requireOwnStore, requireStoreOwner } from "@/lib/server-auth";
import { SALE_STATUSES } from "@/lib/sales-summary";
import { sellerDeliveryByOrder } from "@/lib/seller-delivery.server";
import { checkoutCounts, storefrontVisitors } from "@/lib/posthog-query.server";
import { phoneE164 } from "@/lib/phone";
import {
  buildGrowth,
  periodWindows,
  PERIOD_DAYS,
  type BuyerHistoryRow,
  type GrowthOrder,
  type GrowthPost,
  type GrowthProduct,
  type GrowthResponse,
  type UnpaidOrder,
} from "@/lib/growth-insights";

// Store -> Growth, in one request (lib/growth-insights.ts says what each part
// means). ?storeId= picks which of the caller's stores; it's checked against
// their own stores, never trusted. Everything below runs on the service-role
// key, so it only ever receives that checked id.
const PRIVATE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE });

// PostgREST answers at most 1000 rows a request, so every list is paged.
const PAGE = 1000;
// Ceilings on one request's work, far above any store today. Hitting one sets
// `truncated` and the page says its numbers are partial, rather than
// presenting a cut-off sum as the whole.
const MAX_ORDERS = 20_000;
const MAX_HISTORY = 50_000;
const MAX_PRODUCTS = 5_000;
const MAX_POSTS = 5_000;
const MAX_UNPAID = 5_000;

type Page<T> = (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>;

async function pageAll<T>(load: Page<T>, max: number): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let from = 0; from < max; from += PAGE) {
    const { data, error } = await load(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export const Route = createFileRoute("/api/store/growth")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const storeId = new URL(request.url).searchParams.get("storeId");
        const auth = storeId
          ? await requireStoreOwner(request, storeId)
          : await requireOwnStore(request);
        if (!auth.ok) return auth.response;
        const store = auth.value.storeId;
        // The owner's posts are the store's posts (posts belong to a user).
        const ownerId = auth.value.user.id;

        const now = new Date();
        // The longest period and the one before it.
        const since = new Date(
          periodWindows(Math.max(...PERIOD_DAYS), now).previous.start,
        ).toISOString();

        try {
          // Runs alongside the database reads; it never fails the page.
          const visitors = storefrontVisitors(store, now);
          const checkout = checkoutCounts(store, ownerId, now);
          const [orders, history, products, posts, offers, sellerDelivery, unpaid] =
            await Promise.all([
              pageAll(
                (from, to) =>
                  supabaseAdmin
                    .from("orders")
                    .select(
                      "id, created_at, items_total_kobo, delivery_fee_kobo, delivery_method, buyer_id, guest_email, order_items(product_id, title, image_url, unit_price_kobo, quantity)",
                    )
                    .eq("store_id", store)
                    .in("status", [...SALE_STATUSES])
                    .gte("created_at", since)
                    // id breaks created_at ties, so paging can't skip or repeat.
                    .order("created_at", { ascending: false })
                    .order("id", { ascending: false })
                    .range(from, to),
                MAX_ORDERS,
              ),
              pageAll(
                (from, to) =>
                  supabaseAdmin
                    .from("orders")
                    .select("created_at, buyer_id, guest_email")
                    .eq("store_id", store)
                    .in("status", [...SALE_STATUSES])
                    .order("created_at", { ascending: true })
                    .order("id", { ascending: true })
                    .range(from, to),
                MAX_HISTORY,
              ),
              pageAll(
                (from, to) =>
                  supabaseAdmin
                    .from("products")
                    .select(
                      "id, title, status, created_at, product_variants(id, price, main_image_url, stock_qty, continue_selling_out_of_stock, option1_value, option2_value, option3_value)",
                    )
                    .eq("store_id", store)
                    .order("created_at", { ascending: true })
                    .order("id", { ascending: true })
                    .range(from, to),
                MAX_PRODUCTS,
              ),
              pageAll(
                (from, to) =>
                  supabaseAdmin
                    .from("posts")
                    .select("created_at, post_product_tags(product_id)")
                    .eq("user_id", ownerId)
                    .eq("status", "published")
                    .order("created_at", { ascending: true })
                    .order("id", { ascending: true })
                    .range(from, to),
                MAX_POSTS,
              ),
              supabaseAdmin
                .from("offers")
                .select("id", { count: "exact", head: true })
                .eq("store_id", store)
                .eq("status", "pending"),
              // The seller's own delivery fee on mixed orders, for Sales.
              sellerDeliveryByOrder(store, since),
              // Checkouts left at Pay. ship_to stays here: only the name and
              // phone the buyer typed go to the page, as on the order itself.
              pageAll(
                (from, to) =>
                  supabaseAdmin
                    .from("orders")
                    .select(
                      "id, created_at, items_total_kobo, buyer_id, guest_email, ship_to, order_items(product_id, title, image_url, unit_price_kobo, quantity)",
                    )
                    .eq("store_id", store)
                    .eq("status", "awaiting_payment")
                    .gte("created_at", since)
                    .order("created_at", { ascending: false })
                    .order("id", { ascending: false })
                    .range(from, to),
                MAX_UNPAID,
              ),
            ]);
          if (offers.error) throw offers.error;

          const growthOrders: GrowthOrder[] = orders.rows.map(({ order_items, ...o }) => ({
            ...o,
            seller_delivery_kobo: sellerDelivery.get(o.id) ?? 0,
            items: order_items ?? [],
          }));
          const growthProducts: GrowthProduct[] = products.rows.map(
            ({ product_variants, ...p }) => ({ ...p, variants: product_variants ?? [] }),
          );
          // Only this store's pieces: a seller's post can link another
          // store's product.
          const own = new Set(growthProducts.map((p) => p.id));
          const growthPosts: GrowthPost[] = posts.rows.map((p) => ({
            created_at: p.created_at,
            productIds: (p.post_product_tags ?? [])
              .map((t) => t.product_id)
              .filter((id) => own.has(id)),
          }));

          // The seller trying their own checkout isn't a buyer who left.
          const unpaidOrders: UnpaidOrder[] = unpaid.rows
            .filter((o) => o.buyer_id !== ownerId)
            .map(({ order_items, ship_to, ...o }) => {
              const to = (ship_to ?? {}) as { name?: unknown; phone?: unknown };
              const typed = typeof to.phone === "string" ? to.phone.trim() : "";
              return {
                ...o,
                name: typeof to.name === "string" ? to.name : "",
                phone: typed ? (phoneE164(typed) ?? typed) : null,
                items: order_items ?? [],
              };
            });

          return json({
            ...buildGrowth({
              orders: growthOrders,
              history: history.rows as BuyerHistoryRow[],
              products: growthProducts,
              posts: growthPosts,
              pendingOffers: offers.count ?? 0,
              unpaid: unpaidOrders,
              truncated:
                orders.truncated ||
                history.truncated ||
                products.truncated ||
                posts.truncated ||
                unpaid.truncated,
              now,
            }),
            visitors: await visitors,
            checkout: await checkout,
          } satisfies GrowthResponse);
        } catch (err) {
          console.error("store growth failed", err);
          return json({ error: "Couldn't load growth" }, 500);
        }
      },
    },
  },
});

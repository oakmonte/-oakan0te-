import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { untypedTable } from "@/lib/integrations/my-supabase/untyped";
import { SALE_STATUSES } from "@/lib/sales-summary";

/** order id -> the seller's own-delivery part of a mixed order, in kobo
 *  (orders.seller_delivery_kobo, product-delivery.ts), for a store's sale
 *  orders. Only orders that have one are listed. A separate untyped read:
 *  the column isn't in the generated types yet. Throws on a failed read, so
 *  a page never shows sales short without saying so. */
export async function sellerDeliveryByOrder(
  storeId: string,
  since?: string,
): Promise<Map<string, number>> {
  let query = untypedTable(supabaseAdmin, "orders")
    .select("id, seller_delivery_kobo")
    .eq("store_id", storeId)
    .in("status", [...SALE_STATUSES])
    .gt("seller_delivery_kobo", 0)
    .limit(20_000);
  if (since) query = query.gte("created_at", since);
  const { data, error } = await query;
  if (error) throw error;
  return new Map(
    ((data ?? []) as { id: string; seller_delivery_kobo: number }[]).map((r) => [
      r.id,
      r.seller_delivery_kobo,
    ]),
  );
}

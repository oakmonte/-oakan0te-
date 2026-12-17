import { createMyAnonClient, supabase } from "@/lib/integrations/my-supabase/client";
import { capFor } from "@/lib/cart";
import { stockCeiling, variantLabelOf } from "@/lib/order-lines";

const STORE_COLUMNS = "id, brand_name, store_username, logo_url, bio";
const PUBLIC_PRODUCT_COLUMNS =
  "id, title, description_short, product_variants(id, price, main_image_url, additional_image_urls, stock_qty, continue_selling_out_of_stock, option1_value, option2_value, option3_value)";

let publicClient: ReturnType<typeof createMyAnonClient> | undefined;

export function storefrontHandle(value: string): string | null {
  const input = value.trim().toLowerCase().replace(/^@/, "");
  let handle = input;
  if (input.includes(".oakmonte.store") || input.includes("/") || input.includes(":")) {
    try {
      const url = new URL(input.includes("://") ? input : `https://${input}`);
      if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
      if (url.hostname === "oakmonte.store" || url.hostname === "www.oakmonte.store") {
        handle = /^\/shop\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? "";
      } else {
        handle = /^([a-z0-9-]+)\.oakmonte\.store$/.exec(url.hostname)?.[1] ?? "";
      }
    } catch {
      return null;
    }
  }
  return /^[a-z0-9][a-z0-9._-]{0,63}$/.test(handle) ? handle : null;
}

export async function getShop(handle: string, signal: AbortSignal) {
  const client = (publicClient ??= createMyAnonClient());
  const store = await client
    .from("stores")
    .select(STORE_COLUMNS)
    .eq("store_username", handle)
    .abortSignal(signal)
    .maybeSingle();
  if (store.error) throw store.error;
  if (!store.data) return null;

  const products = await client
    .from("products")
    .select(PUBLIC_PRODUCT_COLUMNS)
    .eq("store_id", store.data.id)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .order("created_at", { referencedTable: "product_variants" })
    .limit(100)
    .abortSignal(signal);
  if (products.error) throw products.error;

  return {
    store: store.data,
    products: products.data.map(({ product_variants, ...product }) => ({
      ...product,
      title: product.title || "Untitled product",
      variants: product_variants.map((variant) => ({
        id: variant.id,
        label: variantLabelOf(variant, product_variants.length),
        price: variant.price,
        photos: [variant.main_image_url, ...(variant.additional_image_urls ?? [])].filter(
          (url): url is string => typeof url === "string" && url.startsWith("https://"),
        ),
        stock: stockCeiling(variant),
        available: variant.price !== null && capFor(stockCeiling(variant)) > 0,
      })),
    })),
  };
}

export type Shop = NonNullable<Awaited<ReturnType<typeof getShop>>>;

export async function getSeller(userId: string, signal: AbortSignal) {
  const stores = await supabase
    .from("stores")
    .select(STORE_COLUMNS)
    .eq("owner_id", userId)
    .order("created_at")
    .abortSignal(signal);
  if (stores.error) throw stores.error;
  return stores.data;
}

export type SellerStore = Awaited<ReturnType<typeof getSeller>>[number];

export async function getSellerProducts(storeId: string, signal: AbortSignal) {
  const { data, error } = await supabase
    .from("products")
    .select("id, title, status, product_variants(main_image_url, price)")
    .eq("store_id", storeId)
    .order("created_at", { ascending: false })
    .order("created_at", { referencedTable: "product_variants" })
    .limit(100)
    .abortSignal(signal);
  if (error) throw error;
  return data;
}

export async function getSellerOrders(storeId: string, signal: AbortSignal) {
  const { data, error } = await supabase
    .from("orders")
    .select("id, status, items_total_kobo, created_at")
    .eq("store_id", storeId)
    .order("created_at", { ascending: false })
    .limit(100)
    .abortSignal(signal);
  if (error) throw error;
  return data;
}

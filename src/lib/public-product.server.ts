import { dropLocks } from "./drop-lock";
import { storeCanonicalAddress } from "./custom-domains.server";
import { createMyAnonClient, type MySupabaseClient } from "./integrations/my-supabase/client";
import { stockCeiling } from "./order-lines";
import { productPageSlug, productPageUrl, productIdFromSlug } from "./product-address";
import { plainLine } from "./share-meta";
import { storeFromHost } from "./store-host";

const publicDb = createMyAnonClient();

export async function loadPublicProduct(
  handle: string,
  slug: string,
  hostname: string,
  client: MySupabaseClient = publicDb,
) {
  const id = productIdFromSlug(slug);
  const hostStore = storeFromHost(hostname);
  if (!id || (hostStore && hostStore !== handle)) return null;

  const { data: store, error: storeError } = await client
    .from("stores")
    .select("id, store_username, brand_name, custom_domain")
    .eq("store_username", handle)
    .eq("personal_storefront_only", false)
    .not("onboarded_at", "is", null)
    .maybeSingle();
  if (storeError) throw storeError;
  if (!store) return null;

  const { data, error } = await client
    .from("products")
    .select(
      "id, title, description_long, description_short, product_variants(price, stock_qty, continue_selling_out_of_stock, main_image_url, additional_image_urls)",
    )
    .eq("id", id)
    .eq("store_id", store.id)
    .eq("status", "active")
    .order("created_at", { referencedTable: "product_variants" })
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const [canonical, locks] = await Promise.all([
    storeCanonicalAddress(store),
    dropLocks(client, [data.id]),
  ]);
  const title = data.title?.trim() || "Untitled";
  const description = data.description_long?.trim() || data.description_short?.trim() || "";
  const variants = data.product_variants ?? [];
  const priced = variants
    .filter((variant): variant is typeof variant & { price: number } => (variant.price ?? 0) > 0)
    .sort((a, b) => a.price - b.price);
  const buyable = priced.filter((variant) => stockCeiling(variant) !== 0);
  const shown = buyable.length ? buyable : priced;
  const price = shown[0]?.price ?? null;
  const photos = [
    ...new Set(
      variants
        .flatMap((variant) => [variant.main_image_url, ...(variant.additional_image_urls ?? [])])
        .filter((photo): photo is string => !!photo && /^https?:\/\//i.test(photo)),
    ),
  ];
  const drop = locks.get(data.id);
  return {
    id: data.id,
    title,
    description: plainLine(description, description.length + 1),
    photos,
    price,
    priceVaries: shown.length > 1 && shown.at(-1)?.price !== price,
    inStock: buyable.length > 0 && !drop,
    drop: drop?.dropTitle ?? null,
    slug: productPageSlug({ id: data.id, title }),
    url: productPageUrl(canonical.url, { id: data.id, title }),
    canonicalReady: canonical.cacheable,
    storeName: store.brand_name || store.store_username,
  };
}

export type PublicProduct = NonNullable<Awaited<ReturnType<typeof loadPublicProduct>>>;

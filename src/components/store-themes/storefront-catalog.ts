import { containsPattern, searchWords } from "./product-search";
import { useEffect, useState } from "react";
import { supabase, type MySupabaseClient } from "@/lib/integrations/my-supabase/client";
import { useStorefrontSeed } from "@/lib/storefront-seed";

export type TilePhoto = {
  url: string;
  /** Which variant this photo belongs to, 0-based and gap-free: variants
   * that uploaded no photo at all are skipped entirely rather than leaving a
   * number the shopper can never swipe to. Always 0 for collections, which
   * have no variants. */
  variant: number;
};

export type PreviewTile = {
  id: string;
  title: string;
  /** Every photo the seller uploaded for this tile, in variant order, cover
   * first within each variant. More than one turns the tile into a swipeable
   * carousel (see CatalogTile in full-preview-blocks.tsx). Empty means "no
   * photo at all" — the caller substitutes its placeholder. */
  photos: TilePhoto[];
  /** How many variants actually contributed a photo. 1 (or 0) means there is
   * nothing for the tile's variant counter to track, so it isn't drawn. */
  variantCount: number;
  price: number | null;
  compareAtPrice: number | null;
};

/** What a storefront's catalog section shows. There is no Collections /
 *  Products switch any more: collections come first, then the products that
 *  aren't in any (visible) collection, and either section simply isn't
 *  there when it has nothing in it. */
export type StorefrontCatalog = {
  /** Active collections, newest first, at most COLLECTION_LIMIT. */
  collections: PreviewTile[];
  /** Active products in no ACTIVE collection, newest first, at most
   *  PRODUCT_LIMIT. A product whose only collection is a draft counts as loose,
   *  or it would vanish from the storefront entirely. */
  products: PreviewTile[];
  /** Full counts, not capped. */
  collectionCount: number;
  looseProductCount: number;
  /** Every active product, in a collection or not. Absent when the read fails
   *  or the cached copy predates the count. */
  productCount?: number;
};

// How many tiles the storefront grid shows; "See all products" has the rest
// (AllProductsPage), this many at a time. Photos are lazy-loaded at the size
// shown, so a full grid stays cheap.
const PRODUCT_LIMIT = 48;
const COLLECTION_LIMIT = 24;

// A cover photo plus its extras, in upload order, with the nulls and the
// blank strings a half-filled form can leave behind dropped.
function gallery(main: string | null, extra: string[] | null): string[] {
  return [main, ...(extra ?? [])].filter(
    (url): url is string => typeof url === "string" && url.trim() !== "",
  );
}

type ProductRowWithVariants = {
  id: string;
  title: string | null;
  product_variants:
    | {
        main_image_url: string | null;
        additional_image_urls: string[] | null;
        price: number | null;
        compare_at_price: number | null;
      }[]
    | null;
};

const PRODUCT_TILE_SELECT =
  "id, title, product_variants(main_image_url, additional_image_urls, price, compare_at_price)";

function productTile(p: ProductRowWithVariants): PreviewTile {
  const variants = p.product_variants ?? [];
  // Deliberately NOT de-duplicated across variants. A size run repeats one
  // photo across every row, so swiping can advance the variant counter
  // without the picture changing — the counter tracks variants, and
  // collapsing identical photo sets would skip variants that exist.
  const photos: TilePhoto[] = [];
  let variant = 0;
  for (const v of variants) {
    const urls = gallery(v.main_image_url, v.additional_image_urls);
    if (urls.length === 0) continue;
    for (const url of urls) photos.push({ url, variant });
    variant += 1;
  }
  return {
    id: p.id,
    title: p.title ?? "Untitled",
    photos,
    variantCount: variant,
    price: variants[0]?.price ?? null,
    compareAtPrice: variants[0]?.compare_at_price ?? null,
  };
}

/** One page of a store's active products, newest first, narrowed to names with
 *  every word of `query`. null when it couldn't be loaded. */
export async function loadProductPage(
  storeId: string,
  { query = "", from = 0 }: { query?: string; from?: number } = {},
): Promise<{ products: PreviewTile[]; total: number } | null> {
  let request = supabase
    .from("products")
    .select(PRODUCT_TILE_SELECT, { count: "exact" })
    .eq("store_id", storeId)
    .eq("status", "active");
  for (const word of searchWords(query)) request = request.ilike("title", containsPattern(word));
  const { data, count, error } = await request
    .order("created_at", { ascending: false })
    // Products imported together can share a time; without a second order the
    // same one could come up on two pages and another on none.
    .order("id")
    .order("created_at", { referencedTable: "product_variants", ascending: true })
    .range(from, from + PRODUCT_LIMIT - 1);
  if (error) {
    // A page past the end, because products were removed meanwhile.
    if (error.code === "PGRST103") return { products: [], total: from };
    console.error("all products", error);
    return null;
  }
  return { products: data.map((p) => productTile(p)), total: count ?? from + data.length };
}

/** Everything a storefront's collection page shows: the collection's own
 *  description, and every ACTIVE product in it, newest first. Drafts stay
 *  out here too -- this is the public storefront. */
export async function loadCollectionPage(
  collectionId: string,
): Promise<{ description: string | null; products: PreviewTile[] }> {
  const [col, prods] = await Promise.all([
    supabase.from("collections").select("description").eq("id", collectionId).maybeSingle(),
    supabase
      .from("products")
      .select(`${PRODUCT_TILE_SELECT}, product_collections!inner(collection_id)`)
      .eq("product_collections.collection_id", collectionId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .order("created_at", { referencedTable: "product_variants", ascending: true }),
  ]);
  if (col.error) console.error("collection page: collection", col.error);
  if (prods.error) console.error("collection page: products", prods.error);
  return {
    description: col.data?.description ?? null,
    products: (prods.data ?? []).map((p) => productTile(p)),
  };
}

/** What a storefront's drop page shows: the drop's ACTIVE collections and
 *  ACTIVE products (drop_collections / drop_products), newest first. */
export async function loadDropPage(
  dropId: string,
): Promise<{ collections: PreviewTile[]; products: PreviewTile[] }> {
  const [cols, prods] = await Promise.all([
    supabase
      .from("collections")
      .select("id, title, image_url, additional_image_urls, drop_collections!inner(drop_id)")
      .eq("drop_collections.drop_id", dropId)
      .eq("status", "active")
      .order("created_at", { ascending: false }),
    supabase
      .from("products")
      .select(`${PRODUCT_TILE_SELECT}, drop_products!inner(drop_id)`)
      .eq("drop_products.drop_id", dropId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .order("created_at", { referencedTable: "product_variants", ascending: true }),
  ]);
  if (cols.error) console.error("drop page: collections", cols.error);
  if (prods.error) console.error("drop page: products", prods.error);
  return {
    collections: (cols.data ?? []).map((c) => ({
      id: c.id,
      title: c.title,
      photos: gallery(c.image_url, c.additional_image_urls).map((url) => ({ url, variant: 0 })),
      variantCount: 1,
      price: null,
      compareAtPrice: null,
    })),
    products: (prods.data ?? []).map((p) => productTile(p)),
  };
}

/** One of `storeId`'s ACTIVE products, for a link to it (?product=<id>), with
 *  its description for the link's preview. null for a draft, a deleted or
 *  hidden product, or another store's -- the store opens without it. */
export async function fetchLinkedProduct(
  storeId: string,
  productId: string,
  client: MySupabaseClient = supabase,
): Promise<{ tile: PreviewTile; description: string | null } | null> {
  const { data, error } = await client
    .from("products")
    .select(`${PRODUCT_TILE_SELECT}, description_long, description_short`)
    .eq("id", productId)
    .eq("store_id", storeId)
    .eq("status", "active")
    .order("created_at", { referencedTable: "product_variants", ascending: true })
    .maybeSingle();
  if (error) console.error("storefront: linked product", error);
  if (!data) return null;
  return {
    tile: productTile(data),
    description: data.description_long?.trim() || data.description_short?.trim() || null,
  };
}

/** `client` is the server's anon client when the storefront loader calls
 *  this (lib/storefront-data.ts); the browser's otherwise. */
export async function fetchCatalog(
  storeId: string,
  client: MySupabaseClient = supabase,
): Promise<StorefrontCatalog> {
  // Everything here feeds the PUBLIC storefront, so drafts stay out on both
  // sides. Collections are few, so all of them come back (for the count);
  // products come back as bare ids plus their collection links first, and
  // only the handful actually shown get their variants and photos.
  const [cols, prods] = await Promise.all([
    client
      .from("collections")
      .select("id, title, image_url, additional_image_urls")
      .eq("store_id", storeId)
      .eq("status", "active")
      .order("created_at", { ascending: false }),
    client
      .from("products")
      .select("id, product_collections(collection_id)", { count: "exact" })
      .eq("store_id", storeId)
      .eq("status", "active")
      .order("created_at", { ascending: false }),
  ]);
  if (cols.error) console.error("storefront catalog: collections", cols.error);
  if (prods.error) console.error("storefront catalog: products", prods.error);

  const activeCollections = cols.data ?? [];
  const activeIds = new Set(activeCollections.map((c) => c.id));
  const looseIds = (prods.data ?? [])
    .filter((p) => !(p.product_collections ?? []).some((l) => activeIds.has(l.collection_id)))
    .map((p) => p.id);

  const shownIds = looseIds.slice(0, PRODUCT_LIMIT);
  let products: PreviewTile[] = [];
  if (shownIds.length > 0) {
    const { data, error } = await client
      .from("products")
      .select(
        "id, title, product_variants(main_image_url, additional_image_urls, price, compare_at_price)",
      )
      .in("id", shownIds)
      // Embedded rows come back in no guaranteed order otherwise, which
      // would let the tile's photo order — and the price below, taken from
      // the first variant — change between two loads of the same product.
      .order("created_at", { referencedTable: "product_variants", ascending: true });
    if (error) console.error("storefront catalog: product details", error);
    const byId = new Map((data ?? []).map((p) => [p.id, p]));
    products = shownIds.flatMap((id) => {
      const p = byId.get(id);
      return p ? [productTile(p)] : [];
    });
  }

  return {
    collections: activeCollections.slice(0, COLLECTION_LIMIT).map((c) => ({
      id: c.id,
      title: c.title,
      photos: gallery(c.image_url, c.additional_image_urls).map((url) => ({ url, variant: 0 })),
      variantCount: 1,
      price: null,
      compareAtPrice: null,
    })),
    products,
    collectionCount: activeCollections.length,
    looseProductCount: looseIds.length,
    productCount: prods.count ?? prods.data?.length,
  };
}

// Shared across every caller for the same store: one storefront asks from
// the grid, the stick-to-page logic and the visibility gate at once, and
// they must agree. Short-lived so a seller who lists something and comes
// back sees it without a reload.
const inflight = new Map<string, Promise<StorefrontCatalog>>();

function loadCatalog(storeId: string): Promise<StorefrontCatalog> {
  let p = inflight.get(storeId);
  if (!p) {
    p = fetchCatalog(storeId);
    inflight.set(storeId, p);
    setTimeout(() => inflight.delete(storeId), 10_000);
  }
  return p;
}

/** The real catalog of `storeId` — the seller's own store while editing, or
 *  the store being viewed on a public storefront. Always caller-supplied
 *  rather than derived from the session, since a viewer with no store of
 *  their own still needs to see the one they're looking at. null means
 *  "don't load"; `catalog` stays null until the first load lands. */
export function useStorefrontCatalog(storeId: string | null): {
  catalog: StorefrontCatalog | null;
  loading: boolean;
} {
  // A public storefront's catalog came with the page (StorefrontDataContext).
  const seeded = useStorefrontSeed(storeId)?.catalog ?? null;
  const [catalog, setCatalog] = useState<StorefrontCatalog | null>(seeded);
  const [loadedFor, setLoadedFor] = useState<string | null>(seeded ? storeId : null);

  useEffect(() => {
    if (!storeId || seeded) return;
    let cancelled = false;
    void loadCatalog(storeId).then((c) => {
      if (cancelled) return;
      setCatalog(c);
      setLoadedFor(storeId);
    });
    return () => {
      cancelled = true;
    };
  }, [storeId, seeded]);

  const current = seeded ?? (storeId && loadedFor === storeId ? catalog : null);
  return { catalog: current, loading: !!storeId && current === null };
}

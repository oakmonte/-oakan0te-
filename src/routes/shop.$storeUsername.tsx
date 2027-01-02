import { createFileRoute, notFound } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { useEffect, useState } from "react";
import { PublicStorefront } from "@/components/store-themes/full-previews";
import { HERO_SLIDESHOW_IMAGES } from "@/components/store-themes/hero-placeholders";
import { cdnSrcSet, IMAGE_SIZES } from "@/lib/cdn-image";
import { productParam } from "@/lib/product-link";
import { productPageUrl } from "@/lib/product-address";
import { shareCard, shareMeta } from "@/lib/share-meta";
import {
  STOREFRONT_CACHE_CONTROL,
  loadStorefrontData,
  type PublicStorefrontData,
  type StorefrontData,
} from "@/lib/storefront-data";
import { StorefrontDataContext } from "@/lib/storefront-seed";
import { TrackedStoreContext } from "@/components/store-themes/live-storefront";
import { useSession } from "@/hooks/use-session";
import { track } from "@/lib/analytics";
import { forgetStorefrontPlace, peekStorefrontPlace } from "@/lib/storefront-return";

// A store's website: the storefront, full screen, and nothing else. Since the
// sellers-only pivot this is what buyers land on; the store profile no longer
// carries the storefront. The seller's own preview of it is the Website tab
// (/home), which renders the same PublicStorefront.
//
// Its first screen is ONE data request. On a direct visit the loader runs on
// the server, next to the database, and the storefront arrives rendered in the
// HTML; on an in-app navigation it's one GET to /api/storefront/<handle>.
// Either way PublicStorefront's hooks read it from StorefrontDataContext
// instead of each fetching their own piece (lib/storefront-data.ts).

const getStorefront = createIsomorphicFn()
  .server(async (handle: string, product?: string): Promise<PublicStorefrontData | null> => {
    const data = await loadStorefrontData(handle, product);
    // The page is public and the same for everyone (the session lives in the
    // browser, never in this HTML), so the edge may cache it.
    setResponseHeader(
      "Cache-Control",
      data?.canonical.cacheable ? STOREFRONT_CACHE_CONTROL : "no-store",
    );
    return data;
  })
  .client(async (handle: string, product?: string): Promise<PublicStorefrontData | null> => {
    const res = await fetch(
      `/api/storefront/${encodeURIComponent(handle)}${product ? `?product=${product}` : ""}`,
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Couldn't load this store (${res.status})`);
    return (await res.json()) as PublicStorefrontData;
  });

/** The first hero photo -- the page's largest paint on a phone. */
function heroImage(data: StorefrontData): string {
  return data.customization?.slideshowImages[0] ?? HERO_SLIDESHOW_IMAGES[0];
}

export const Route = createFileRoute("/shop/$storeUsername")({
  // ?tab=messages opens the store on its Messages tab; &folder=orders on
  // its Orders folder. ?product=<id> opens that product (lib/product-link.ts).
  validateSearch: (
    search: Record<string, unknown>,
  ): { tab?: "home" | "messages"; folder?: "orders"; product?: string } => ({
    ...(search.tab === "messages" || search.tab === "home" ? { tab: search.tab } : {}),
    ...(search.folder === "orders" ? { folder: "orders" as const } : {}),
    ...(productParam(search.product) ? { product: productParam(search.product) } : {}),
  }),
  loaderDeps: ({ search }) => ({ product: search.product }),
  loader: async ({ params, deps }) => {
    const data = await getStorefront(params.storeUsername, deps.product);
    if (!data) throw notFound();
    return data;
  },
  // Matches the edge cache: going back to a store within a minute reuses it.
  staleTime: 60_000,
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [{ title: "Shop — Oakmonte" }] };
    const hero = heroImage(loaderData);
    const srcSet = cdnSrcSet(hero);
    const card = shareCard(loaderData);
    const storeCanonical = loaderData.canonical?.cacheable ? loaderData.canonical.url : null;
    const product = loaderData.linkedProduct?.tile;
    const canonical =
      product && storeCanonical ? productPageUrl(storeCanonical, product) : storeCanonical;
    return {
      meta: [
        {
          title: `${loaderData.linkedProduct?.tile.title ?? (loaderData.store.brand_name || "Shop")} — Oakmonte`,
        },
        ...shareMeta(canonical ? { ...card, url: canonical } : card),
        ...(loaderData.catalog.productCount === 0 ? [{ name: "robots", content: "noindex" }] : []),
      ],
      links: [
        ...(canonical ? [{ rel: "canonical", href: canonical }] : []),
        {
          rel: "preload",
          as: "image",
          href: hero,
          fetchPriority: "high",
          ...(srcSet ? { imageSrcSet: srcSet, imageSizes: IMAGE_SIZES.hero } : {}),
        },
      ],
    };
  },
  component: ShopPage,
  notFoundComponent: StoreNotFound,
});

/** The storefront a buyer last had open (read by the cart). */
export const LAST_STORE_KEY = "oakmonte:last-store";

function StoreNotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-black px-10 text-center text-white">
      <p className="text-[20px] font-bold">This store doesn&apos;t exist</p>
      <p className="mt-2 text-[14.5px] text-white/55">Check the link and try again.</p>
      {/* The full address: on a store's own one, "/" is this page again. */}
      <a
        href="https://oakmonte.store"
        className="mt-6 grid h-12 place-items-center rounded-full bg-white px-6 text-[15px] font-semibold text-black"
      >
        Go to Oakmonte
      </a>
    </div>
  );
}

function ShopPage() {
  const data = Route.useLoaderData();
  const { storeUsername } = Route.useParams();
  const { tab, folder } = Route.useSearch();
  // Back from a page opened on this store (an order, from Messages ->
  // Orders): reopen that tab and folder, once. Read at mount -- a client
  // navigation, so there's no server HTML to disagree with.
  const [place] = useState(() => peekStorefrontPlace(storeUsername));
  useEffect(() => {
    if (place) forgetStorefrontPlace();
  }, [place]);

  useEffect(() => {
    // So the cart's "Start shopping" can send a buyer back to this store.
    try {
      localStorage.setItem(LAST_STORE_KEY, storeUsername);
    } catch {
      // Storage blocked: the cart falls back to going back.
    }
  }, [data, storeUsername]);

  // A visit, for the seller's Growth page. The seller looking at their own
  // store isn't one; wait for the session to know.
  const { user, loading: sessionLoading } = useSession();
  const storeId = data.store.id;
  const isOwner = !!user && user.id === data.store.owner_id;
  const tracked = storeId && !sessionLoading && !isOwner ? storeId : null;
  useEffect(() => {
    if (tracked) track("storefront_viewed", { store_id: tracked });
  }, [tracked]);

  return (
    <StorefrontDataContext.Provider value={data}>
      <div className="min-h-dvh">
        <TrackedStoreContext.Provider value={tracked}>
          <PublicStorefront
            storeId={data.store.id}
            paintChrome
            // A product link opens on the shop, where its page lives.
            initialTab={tab ?? (data.linkedProduct ? "shop" : place?.tab)}
            initialFolder={tab ? folder : place?.folder}
          />
        </TrackedStoreContext.Provider>
      </div>
    </StorefrontDataContext.Provider>
  );
}

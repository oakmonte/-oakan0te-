// The card a store or product link unfurls into (WhatsApp, Instagram,
// Snapchat, iMessage, X). Crawlers run no JavaScript, so /shop/$storeUsername
// puts these in its server-rendered <head>; each one replaces the site-wide
// tag of the same name in __root.tsx.

import type { StorefrontData } from "./storefront-data";
import { ogImageMeta } from "./og-image";
import { withCheckout, withProduct } from "./product-link";
import { storefrontUrl } from "./store-host";

const ORIGIN = "https://oakmonte.store";
const CDN_HOST = "cdn.oakmonte.store";

/** Widths vite.config.ts allows Vercel to resize to (`images.sizes`): keep the
 *  two in step, or Vercel answers 400 and the card has no picture. */
export const CARD_WIDTHS = { png: 384, photo: 828 } as const;

/** A photo small enough for a link card. WhatsApp drops a picture over about
 *  600 KB, and sellers' originals run to 3 MB, so it goes through Vercel's
 *  image resizer. A PNG stays a PNG (crawlers don't ask for WebP), which is
 *  several times heavier per pixel, so it's asked for smaller -- still over
 *  the 300px WhatsApp wants. Photos on other hosts are used as they are. */
export function cardImage(src: string): string | null {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null; // A bundled placeholder, not the seller's photo.
  }
  if (url.protocol !== "https:") return null;
  if (url.host !== CDN_HOST) return url.toString();
  const width = /\.png$/i.test(url.pathname) ? CARD_WIDTHS.png : CARD_WIDTHS.photo;
  return `${ORIGIN}/_vercel/image?url=${encodeURIComponent(url.toString())}&w=${width}&q=75`;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** One plain line from a description, which the product form saves as HTML. */
export function plainLine(html: string | null | undefined, max = 160): string {
  const text = (html ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#(\d{1,6})|([a-z]+));/gi, (whole, code, name) => {
      if (code) return Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : " ";
      return ENTITIES[String(name).toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...text];
  return chars.length <= max
    ? text
    : `${chars
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`;
}

export type ShareCard = {
  title: string;
  description: string;
  url: string;
  /** null: nothing of the seller's to show, so Oakmonte's own picture. */
  image: string | null;
  price: number | null;
};

const firstCard = (urls: (string | null | undefined)[]) => {
  for (const u of urls) {
    const image = u ? cardImage(u) : null;
    if (image) return image;
  }
  return null;
};

/** A "straight to checkout" link's card: the product's, saying what a tap does. */
export function checkoutCard({
  store,
  linkedProduct,
}: Pick<StorefrontData, "store"> & {
  linkedProduct: NonNullable<StorefrontData["linkedProduct"]>;
}): ShareCard {
  const home = storefrontUrl(store.store_username, undefined, store.custom_domain);
  return {
    ...productCard(store, linkedProduct),
    description: `Tap to buy from ${store.brand_name || store.store_username}.`,
    url: withCheckout(home, linkedProduct.tile.id),
  };
}

function productCard(
  store: StorefrontData["store"],
  { tile, description }: NonNullable<StorefrontData["linkedProduct"]>,
): ShareCard {
  const price = tile.price && tile.price > 0 ? tile.price : null;
  return {
    title: price ? `${tile.title} · ₦${price.toLocaleString("en-NG")}` : tile.title,
    description:
      plainLine(description) || `Shop it from ${store.brand_name || store.store_username}.`,
    url: withProduct(storefrontUrl(store.store_username, undefined, store.custom_domain), tile.id),
    image: firstCard([...tile.photos.map((p) => p.url), store.logo_url]),
    price,
  };
}

export function shareCard(data: StorefrontData): ShareCard {
  const { store, catalog, linkedProduct } = data;
  const brand = store.brand_name || store.store_username;
  const home = storefrontUrl(store.store_username, undefined, store.custom_domain);

  if (linkedProduct) return productCard(store, linkedProduct);

  const names = [...catalog.products, ...catalog.collections].slice(0, 3).map((t) => t.title);
  return {
    title: brand,
    description: plainLine(
      names.length > 0 ? `Shop ${names.join(", ")} and more from ${brand}.` : `Shop ${brand}.`,
    ),
    url: home,
    image: firstCard([
      ...(data.customization?.slideshowImages ?? []),
      ...[...catalog.products, ...catalog.collections].map((t) => t.photos[0]?.url),
      store.logo_url,
    ]),
    price: null,
  };
}

/** The card as head() meta. */
export function shareMeta(card: ShareCard) {
  return [
    { name: "description", content: card.description },
    { property: "og:site_name", content: "Oakmonte" },
    { property: "og:type", content: card.price ? "product" : "website" },
    { property: "og:title", content: card.title },
    { property: "og:description", content: card.description },
    { property: "og:url", content: card.url },
    { name: "twitter:title", content: card.title },
    { name: "twitter:description", content: card.description },
    ...(card.image
      ? [
          { property: "og:image", content: card.image },
          { property: "og:image:alt", content: card.title },
          { name: "twitter:image", content: card.image },
        ]
      : ogImageMeta("home", "Oakmonte")),
    ...(card.price
      ? [
          { property: "product:price:amount", content: String(card.price) },
          { property: "product:price:currency", content: "NGN" },
        ]
      : []),
  ];
}

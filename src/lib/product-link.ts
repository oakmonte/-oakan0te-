// A product's own link: the store's address plus ?product=<id>. It opens the
// store with that product's page on top, on every address a store has
// (reazy.oakmonte.store, amaka.com, oakmonte.store/shop/reazy) without a
// route of its own -- the store page's loader reads it, so the link's preview
// (share-meta.ts) is in the HTML for WhatsApp and the rest to read.

import { STORE_SUBDOMAINS, storeFromHost, storefrontUrl } from "./store-host";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ?product= as a product id, or undefined for anything that can't be one. */
export function productParam(value: unknown): string | undefined {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : undefined;
}

/** `storeUrl` (storefrontUrl) with the product on it. */
export function withProduct(storeUrl: string, productId: string): string {
  const url = new URL(storeUrl);
  url.searchParams.set("product", productId);
  return url.toString();
}

/** `storeUrl` (storefrontUrl) straight to paying for the product. With no
 *  variant named, checkout asks the buyer to pick one. */
export function withCheckout(storeUrl: string, productId: string, variantId?: string): string {
  const url = new URL(`/checkout/${productId}`, storeUrl);
  if (variantId) url.searchParams.set("variant", variantId);
  return url.toString();
}

/** Where a short link goes: the product's page, or straight to paying for it. */
export type ShortLinkKind = "p" | "buy";

/** A product's short code: the start of its id, so there is nothing to store
 *  and every product already has one. Short enough to type off a picture. */
const CODE_LENGTH = 8;

/** The link people are sent: jade.oakmonte.store/p/1a2b3c4d. The server turns
 *  it into the full one (short-link.server.ts), and a chat app reading it for
 *  a preview follows it there. */
export function shortProductUrl(storeUrl: string, productId: string, kind: ShortLinkKind): string {
  return new URL(`/${kind}/${productId.slice(0, CODE_LENGTH).toLowerCase()}`, storeUrl).toString();
}

/** The ids a short code can stand for, or null for anything that isn't one. */
export function shortCodeRange(code: string): { from: string; to: string } | null {
  if (!/^[0-9a-f]{8}$/i.test(code)) return null;
  const start = code.toLowerCase();
  return {
    from: `${start}-0000-0000-0000-000000000000`,
    to: `${start}-ffff-ffff-ffff-ffffffffffff`,
  };
}

/** The link a product's Share button sends. On the store's own site, that
 *  site (so a custom domain stays amaka.com); anywhere else, the store's
 *  public address. Browser only. */
export function shareableProductUrl(handle: string, productId: string): string {
  const { hostname, origin } = window.location;
  const store =
    storeFromHost(hostname) === handle
      ? origin
      : storefrontUrl(handle, STORE_SUBDOMAINS ? undefined : origin);
  return shortProductUrl(store, productId, "p");
}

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

/** The link a product's Share button sends. On the store's own site, that
 *  site (so a custom domain stays amaka.com); anywhere else, the store's
 *  public address. Browser only. */
export function shareableProductUrl(handle: string, productId: string): string {
  const { hostname, origin } = window.location;
  if (storeFromHost(hostname) === handle) return withProduct(origin, productId);
  return withProduct(storefrontUrl(handle, STORE_SUBDOMAINS ? undefined : origin), productId);
}

// Store subdomains: reazy.oakmonte.store is the reazy storefront, the same page
// as oakmonte.store/shop/reazy.
//
// Two halves, both dormant until the wildcard domain (*.oakmonte.store) is
// added in Vercel -- no subdomain reaches the app before that:
//
//   - The router's `rewrite` (router.tsx) maps the subdomain's "/" onto
//     /shop/<store> on the way in, and back to "/" on the way out, on the
//     server and in the browser alike, so the address bar stays
//     reazy.oakmonte.store. Every other path (/cart, /checkout/..., /order/...,
//     /api/..., /assets/...) works unchanged on the subdomain.
//   - storefrontUrl() hands out the subdomain address only once
//     VITE_STORE_SUBDOMAINS=true, so no seller is given a link that doesn't
//     resolve yet. Flip it the day the wildcard domain is live.
//
// Worth knowing before switching on: each subdomain is its own origin, so a
// sign-in, cart or service worker on oakmonte.store isn't shared with
// reazy.oakmonte.store (Supabase keeps its session in localStorage, per origin).
// Buyers on a storefront already use their own buyer session, so that's fine
// for shopping; Supabase's auth Redirect URLs also need https://*.oakmonte.store/**.

export const ROOT_DOMAIN = "oakmonte.store";

/** Subdomains that are never a store: Oakmonte's own hosts. */
const RESERVED = new Set([
  "www",
  "app",
  "api",
  "cdn",
  "admin",
  "mail",
  "email",
  "staging",
  "test",
  "dev",
  "help",
  "support",
  "blog",
  "status",
  "shop",
  "store",
]);

/** A store handle as store_username allows it: lowercase letters, digits, dashes. */
const HANDLE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The store a hostname belongs to, or null. reazy.oakmonte.store -> "reazy".
 *  reazy.localhost works too, for trying it in development. */
export function storeFromHost(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  for (const root of [ROOT_DOMAIN, "localhost"]) {
    if (!host.endsWith(`.${root}`)) continue;
    const sub = host.slice(0, -(root.length + 1));
    if (sub.includes(".") || RESERVED.has(sub) || !HANDLE.test(sub)) return null;
    return sub;
  }
  return customDomainStore(host);
}

/** The cookie server.ts sets on a seller's own domain (amaka.com) naming the
 *  store it shows; the server itself sees that request as the store's
 *  subdomain. */
export const STORE_COOKIE = "oak-store";

/** In the browser on a custom domain: the store server.ts said it shows. */
function customDomainStore(host: string): string | null {
  if (typeof document === "undefined" || host === ROOT_DOMAIN || !host.includes(".")) return null;
  if (host.endsWith(".vercel.app") || /^[\d.]+$/.test(host)) return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${STORE_COOKIE}=([^;]+)`));
  const handle = match?.[1] ?? null;
  return handle && HANDLE.test(handle) ? handle : null;
}

/** Match storefront and product pages under /shop on every store host. */
export function rewriteStoreHostIn(url: URL): URL | undefined {
  const store = storeFromHost(url.hostname);
  if (!store || (url.pathname !== "/" && !url.pathname.startsWith("/products/"))) return undefined;
  const next = new URL(url.href);
  next.pathname = `/shop/${store}${url.pathname === "/" ? "" : url.pathname}`;
  return next;
}

/** Keep /shop/<handle> out of the public store hostname's address bar. */
export function rewriteStoreHostOut(url: URL): URL | undefined {
  const store = storeFromHost(url.hostname);
  const prefix = `/shop/${store}`;
  if (!store || (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/products/`)))
    return undefined;
  const next = new URL(url.href);
  next.pathname = url.pathname.slice(prefix.length) || "/";
  return next;
}

/** Whether store links use subdomains yet (VITE_STORE_SUBDOMAINS=true). */
export const STORE_SUBDOMAINS = import.meta.env.VITE_STORE_SUBDOMAINS === "true";

/** The public address of a store, to show or share. A connected custom
 *  domain (amaka.com) wins when the caller knows it. */
export function storefrontUrl(
  username: string,
  origin = `https://${ROOT_DOMAIN}`,
  customDomain?: string | null,
): string {
  if (customDomain) return `https://${customDomain}`;
  return STORE_SUBDOMAINS
    ? `https://${username}.${ROOT_DOMAIN}`
    : `${origin}/shop/${encodeURIComponent(username)}`;
}

/** The same address without the scheme, for display ("reazy.oakmonte.store"). */
export function storefrontLabel(username: string): string {
  return STORE_SUBDOMAINS ? `${username}.${ROOT_DOMAIN}` : `${ROOT_DOMAIN}/shop/${username}`;
}

/** The link a storefront's Share button sends: always the store's own
 *  address (wahaala.oakmonte.store), never Oakmonte's (oakmonte.store/...).
 *  On the store's own site, the page you're on; in the seller's preview or on
 *  oakmonte.store/shop/<handle>, the store's address. Browser only. */
export function shareableStoreUrl(handle?: string | null): string {
  const { hostname, pathname, search } = window.location;
  // Sharing the store after arriving by a product's link (?product=) shares
  // the store; the product has its own Share button (product-link.ts).
  const here = new URL(window.location.href);
  here.searchParams.delete("product");
  const href = here.toString();
  if (storeFromHost(hostname)) return href;
  const shop = pathname.match(/^\/shop\/([^/]+)(\/.*)?$/);
  const store = handle ?? (shop ? decodeURIComponent(shop[1]) : null);
  if (!store) return href;
  // A page deeper than the store's home (a product): same path on the store's host.
  if (STORE_SUBDOMAINS && shop?.[2]) return `${storefrontUrl(store)}${pathname}${search}`;
  return storefrontUrl(store);
}

/** Paths a store's own address (subdomain or custom domain) serves: the
 *  store, and the buyer's way through it -- bag, checkout, order. Anything
 *  else is the seller app (/home, /store, /create, /messages, /sign-in...),
 *  which a shopper has no business landing in; on a store address those go
 *  back to the store instead (server.ts for a page load, the root route's
 *  beforeLoad for an in-app navigation). Files (a dot in the last segment),
 *  /api, server functions and the analytics relay pass untouched. */
const BUYER_PREFIXES = [
  "/shop/",
  "/products/",
  // Short product links (product-link.ts).
  "/p/",
  "/buy/",
  "/checkout/",
  "/order/",
  "/api/",
  "/assets/",
  "/relay/",
  "/.well-known/",
  // TanStack Start's own endpoints (server functions: /_serverFn/...).
  "/_",
];
const BUYER_PATHS = new Set([
  "/",
  "/cart",
  "/orders",
  "/privacy",
  "/terms",
  "/data-deletion",
  "/auth/callback",
  // The rider page, named in the courier note and on the seller's order.
  "/rider",
  "/rider/",
]);

export function isStorePath(pathname: string): boolean {
  if (BUYER_PATHS.has(pathname)) return true;
  if (BUYER_PREFIXES.some((p) => pathname.startsWith(p))) return true;
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return last.includes(".");
}

/** In the browser: the store this address belongs to, or null (Oakmonte's
 *  own domain, a preview deploy, localhost, the server). */
export function currentStoreHost(): string | null {
  return typeof window === "undefined" ? null : storeFromHost(window.location.hostname);
}

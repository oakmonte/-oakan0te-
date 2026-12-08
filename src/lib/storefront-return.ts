import type { StorefrontTab } from "@/components/store-themes/StorefrontNav";

/** Where on a store's website a shopper was when they left it for a page of
 *  its own -- an order opened from Messages -> Orders. The storefront keeps
 *  its tab and folder in component state, which a page change throws away;
 *  this carries them across so Back lands on the same tab and folder, not
 *  the store's front page. Session storage: one tab's trip, gone with it. */
export type StorefrontPlace = {
  /** The store's handle (/shop/<store>). */
  store: string;
  tab: StorefrontTab;
  /** Messages' folder, when tab is "messages". */
  folder?: "all" | "unread" | "offers" | "orders";
};

const KEY = "oakmonte:storefront-place";

export function rememberStorefrontPlace(place: StorefrontPlace) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(place));
  } catch {
    // Storage blocked: Back lands on the store's front page, as before.
  }
}

/** The remembered place, if it was on this store (or any store, without one). */
export function peekStorefrontPlace(store?: string): StorefrontPlace | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const place = JSON.parse(raw) as StorefrontPlace;
    if (typeof place?.store !== "string") return null;
    return !store || place.store === store ? place : null;
  } catch {
    return null;
  }
}

export function forgetStorefrontPlace() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}

/** The store handle in an internal /shop/<store> path. */
export function storeOfShopPath(pathname: string): string | null {
  const m = /^\/shop\/([^/]+)\/?$/.exec(pathname);
  return m ? decodeURIComponent(m[1]) : null;
}

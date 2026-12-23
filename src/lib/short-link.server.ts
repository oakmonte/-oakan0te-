// Short product links: jade.oakmonte.store/p/1a2b3c4d opens the product's
// page, /buy/1a2b3c4d goes straight to paying. The code is the start of the
// product's id (product-link.ts), looked up among the products of the store
// whose address it is on, so two stores can never answer for each other.
//
// Reads with the anon key: a draft can't be found, and its link opens the
// store instead, as its full link does.

import { createMyAnonClient } from "@/lib/integrations/my-supabase/client";
import { shortCodeRange, type ShortLinkKind } from "./product-link";
import { storeFromHost } from "./store-host";

export type ShortLinkMatch = { id: string; handle: string };

/** Where a short link leads, given the live products its code matched. A path,
 *  so a seller's own domain keeps its address. On a store's address its home is
 *  "/" (store-host.ts); on Oakmonte's own it is /shop/<handle>. Anything but
 *  exactly one match opens the home page rather than guess. */
export function shortLinkTarget(
  matches: ShortLinkMatch[],
  kind: ShortLinkKind,
  store: string | null,
): string {
  if (matches.length !== 1) return "/";
  const { id, handle } = matches[0];
  if (kind === "buy") return `/checkout/${id}`;
  return `${store ? "/" : `/shop/${encodeURIComponent(handle)}`}?product=${id}`;
}

export async function followShortLink(
  request: Request,
  code: string,
  kind: ShortLinkKind,
): Promise<Response> {
  const store = storeFromHost(new URL(request.url).hostname);
  const range = shortCodeRange(code);
  let matches: ShortLinkMatch[] = [];
  if (range) {
    let query = createMyAnonClient()
      .from("products")
      .select("id, stores!inner(store_username)")
      .eq("status", "active")
      .gte("id", range.from)
      .lte("id", range.to);
    if (store) query = query.eq("stores.store_username", store);
    const { data, error } = await query.limit(2);
    if (error) console.error("short link:", error.message);
    matches = (data ?? []).map((p) => ({ id: p.id, handle: p.stores.store_username }));
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: shortLinkTarget(matches, kind, store),
      // Never remembered as a miss: the product may go live a minute later.
      "Cache-Control": matches.length === 1 ? "public, max-age=0, s-maxage=300" : "no-store",
    },
  });
}

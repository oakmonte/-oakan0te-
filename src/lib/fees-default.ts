import { supabase } from "@/lib/integrations/my-supabase/client";

// "Customer covers the fees" on a new product starts the way this store last
// left it: turn it off once and it stays off, on every product after, until
// it's turned on again. On for a store that never chose.
//
// The last choice is on the store's newest hand-listed product, so it follows
// the seller to another phone. This device also keeps it, for what that can't
// show: a switch flipped while editing an older product, and a product still
// being saved when the next one is started.

export type FeesChoice = { on: boolean; at: number };

const key = (storeId: string) => `oak-fees-choice:${storeId}`;

/** The newer of the two wins. */
export function latestFeesChoice(kept: FeesChoice | null, listed: FeesChoice | null): boolean {
  if (!kept || !listed) return (kept ?? listed)?.on ?? true;
  return listed.at > kept.at ? listed.on : kept.on;
}

export function parseFeesChoice(raw: string | null): FeesChoice | null {
  try {
    const value = JSON.parse(raw ?? "null") as Partial<FeesChoice> | null;
    return typeof value?.on === "boolean" && typeof value.at === "number"
      ? { on: value.on, at: value.at }
      : null;
  } catch {
    return null;
  }
}

/** What this device remembers, straight away. */
export function keptFeesChoice(storeId: string): FeesChoice | null {
  try {
    return parseFeesChoice(window.localStorage.getItem(key(storeId)));
  } catch {
    return null; // private mode
  }
}

export function rememberFeesChoice(storeId: string, on: boolean) {
  try {
    window.localStorage.setItem(key(storeId), JSON.stringify({ on, at: Date.now() }));
  } catch {
    /* the product itself still says so */
  }
}

/** How a new product in this store should start. */
export async function loadFeesDefault(storeId: string): Promise<boolean> {
  const kept = keptFeesChoice(storeId);
  // Hand-listed only: an import never asked the seller.
  const { data } = await supabase
    .from("products")
    .select("pass_fees_to_buyer, created_at")
    .eq("store_id", storeId)
    .eq("source_platform", "manual")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const listed = data ? { on: data.pass_fees_to_buyer, at: Date.parse(data.created_at) } : null;
  return latestFeesChoice(kept, listed);
}

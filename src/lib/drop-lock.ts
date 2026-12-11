import type { MySupabaseClient } from "@/lib/integrations/my-supabase/client";

// A product in a drop that hasn't started yet can be seen but not bought
// (Diadem, 2026-12-11). It belongs to the drop directly (drop_products) or
// through a collection in the drop (drop_collections). Once the drop starts
// it sells like anything else, and a drop with no start time never locks.
//
// Checked twice from this one file: the product page (to say so and grey the
// buttons) and fetchRates on the server (which every checkout and every
// order goes through), so the lock can't be skipped from the browser.

export type DropLock = { dropTitle: string; startsAt: string };

type DropRef = { title: string; starts_at: string | null } | null;

/** The lock a set of drops puts on a product: the one starting LAST, since
 *  the product can't be bought until every drop it's in has started. Null
 *  when none is still to start. Pure, for the tests. */
export function lockFrom(drops: DropRef[], now: Date = new Date()): DropLock | null {
  let lock: DropLock | null = null;
  for (const d of drops) {
    if (!d?.starts_at || new Date(d.starts_at).getTime() <= now.getTime()) continue;
    if (!lock || d.starts_at > lock.startsAt) lock = { dropTitle: d.title, startsAt: d.starts_at };
  }
  return lock;
}

/** Locks for the given products, keyed by product id; unlocked ones are left
 *  out. Throws if a lookup fails, so a caller can refuse rather than sell. */
export async function dropLocks(
  client: MySupabaseClient,
  productIds: string[],
  now: Date = new Date(),
): Promise<Map<string, DropLock>> {
  const locks = new Map<string, DropLock>();
  if (productIds.length === 0) return locks;

  const [direct, links] = await Promise.all([
    client
      .from("drop_products")
      .select("product_id, drops(title, starts_at)")
      .in("product_id", productIds),
    client
      .from("product_collections")
      .select("product_id, collection_id")
      .in("product_id", productIds),
  ]);
  if (direct.error) throw new Error(direct.error.message);
  if (links.error) throw new Error(links.error.message);

  const collectionIds = [...new Set((links.data ?? []).map((l) => l.collection_id))];
  const viaCollection =
    collectionIds.length === 0
      ? { data: [], error: null }
      : await client
          .from("drop_collections")
          .select("collection_id, drops(title, starts_at)")
          .in("collection_id", collectionIds);
  if (viaCollection.error) throw new Error(viaCollection.error.message);

  const byCollection = new Map<string, DropRef[]>();
  for (const row of viaCollection.data ?? []) {
    const list = byCollection.get(row.collection_id) ?? [];
    list.push(row.drops as DropRef);
    byCollection.set(row.collection_id, list);
  }
  const byProduct = new Map<string, DropRef[]>();
  for (const row of direct.data ?? []) {
    const list = byProduct.get(row.product_id) ?? [];
    list.push(row.drops as DropRef);
    byProduct.set(row.product_id, list);
  }
  for (const l of links.data ?? []) {
    const list = byProduct.get(l.product_id) ?? [];
    list.push(...(byCollection.get(l.collection_id) ?? []));
    byProduct.set(l.product_id, list);
  }
  for (const [id, drops] of byProduct) {
    const lock = lockFrom(drops, now);
    if (lock) locks.set(id, lock);
  }
  return locks;
}

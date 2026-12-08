import { useCallback, useEffect, useState } from "react";
import { recall, remember } from "@/lib/remembered";
import { useSession } from "@/hooks/use-session";
import { supabase } from "@/lib/integrations/my-supabase/client";

export type OwnedStoreSummary = { id: string; brand_name: string; store_username: string };

const ACTIVE_STORE_KEY = "oak_active_store_id";

/** Fired after a store's own details change (EditIdentitySheet renames it),
 *  so every screen holding the stores list reads it again. */
const STORES_CHANGED = "oak:stores-changed";

export function announceStoresChanged() {
  window.dispatchEvent(new Event(STORES_CHANGED));
}

function readStoredActiveId(): string | null {
  try {
    return sessionStorage.getItem(ACTIVE_STORE_KEY);
  } catch {
    return null;
  }
}

function writeStoredActiveId(id: string) {
  try {
    sessionStorage.setItem(ACTIVE_STORE_KEY, id);
  } catch {
    // Safari private browsing etc — the switcher just won't survive a reload.
  }
}

/** Every store the signed-in user owns, oldest first — the same tie-break
 *  order requireOwnStore uses server-side, so the client and server agree on
 *  which store is "the" store for an account that only has one. */
export function useOwnStores(enabled = true) {
  const { user, loading: sessionLoading } = useSession();
  const [stores, setStores] = useState<OwnedStoreSummary[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const reread = () => setVersion((v) => v + 1);
    window.addEventListener(STORES_CHANGED, reread);
    return () => window.removeEventListener(STORES_CHANGED, reread);
  }, []);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user || !enabled) {
      setStores([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    // Last-known stores first (instant, and offline); the fetch refreshes them.
    const key = `stores:${user.id}`;
    const cached = recall<OwnedStoreSummary[]>(key);
    if (cached) {
      setStores(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    supabase
      .from("stores")
      .select("id, brand_name, store_username")
      .eq("owner_id", user.id)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          // Keep the last-known-good stores list on a failed refetch (e.g. a
          // flaky mobile network re-running this off a TOKEN_REFRESHED/user
          // change) instead of clobbering it to [] -- that emptied list
          // drives useActiveStore's storeId to null, which unmounts anything
          // gated on storeId (VariantMatrixBuilder among them) and silently
          // loses in-progress state like an open Inventory sheet.
          console.error("useOwnStores: failed to load stores", error);
          setLoading(false);
          return;
        }
        setStores(data ?? []);
        remember(key, data ?? []);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, sessionLoading, enabled, version]);

  return { stores, loading };
}

/** The store every /store/* screen should read and write. Defaults to the
 *  oldest store and remembers an explicit pick from the store switcher (in
 *  sessionStorage, so it's per-tab and never touches the localStorage session
 *  token) for the rest of that pick's relevance — cleared the moment it no
 *  longer names one of the account's stores. */
export function useActiveStore(enabled = true) {
  const { stores, loading } = useOwnStores(enabled);
  const [activeId, setActiveIdState] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (stores.length === 0) {
      setActiveIdState(null);
      return;
    }
    const stored = readStoredActiveId();
    const valid = stored && stores.some((s) => s.id === stored);
    setActiveIdState(valid ? stored : stores[0].id);
  }, [stores, loading]);

  const setActiveId = useCallback((id: string) => {
    writeStoredActiveId(id);
    setActiveIdState(id);
  }, []);

  const store = stores.find((s) => s.id === activeId) ?? null;

  return { store, storeId: store?.id ?? null, stores, loading, setActiveId };
}

/** `enabled` false skips the stores-by-owner fetch, for a hook that was handed
 *  a store explicitly (a public storefront) and only calls this because hooks
 *  can't be called conditionally.
 *
 *  Thin version of useActiveStore for call sites that only need the id — most
 *  of the dashboard's data hooks, which just want one uuid to filter by. */
export function useActiveStoreId(enabled = true) {
  const { storeId, loading } = useActiveStore(enabled);
  return { storeId, loading };
}

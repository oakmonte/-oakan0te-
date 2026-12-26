import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  clearActiveStore,
  onActiveStoreChange,
  pinTab,
  resolveActiveStore,
  saveActiveStore,
  savedActiveStore,
} from "@/lib/active-store";
import { recall, remember } from "@/lib/remembered";
import { sharedRead } from "@/lib/shared-read";
import { useSession } from "@/hooks/use-session";
import { supabase } from "@/lib/integrations/my-supabase/client";

export type OwnedStoreSummary = { id: string; brand_name: string; store_username: string };

/** A page can hold a dozen or more parts that each need the store; opening one
 *  asked the server for the same list once per part. */
const storesRead = sharedRead<Awaited<ReturnType<typeof fetchStores>>>();

function fetchStores(userId: string) {
  return supabase
    .from("stores")
    .select("id, brand_name, store_username")
    .eq("owner_id", userId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
}

/** Fired after a store's own details change (EditIdentitySheet renames it),
 *  so every screen holding the stores list reads it again. */
const STORES_CHANGED = "oak:stores-changed";

export function announceStoresChanged() {
  // Anything still on its way was asked before the change.
  storesRead.forget();
  window.dispatchEvent(new Event(STORES_CHANGED));
}

/** A store just created: in the remembered list at once, so the next screen
 *  opens on it instead of waiting for a refetch. */
export function addOwnedStore(userId: string, store: OwnedStoreSummary) {
  const key = `stores:${userId}`;
  const known = recall<OwnedStoreSummary[]>(key) ?? [];
  if (known.length > 0) remember(key, [...known.filter((s) => s.id !== store.id), store]);
  saveActiveStore(userId, store.id);
  announceStoresChanged();
}

/** Every store the signed-in user owns, oldest first — the same tie-break
 *  order requireOwnStore uses server-side, so the client and server agree on
 *  which store is "the" store for an account that only has one. */
export function useOwnStores(enabled = true) {
  const { user, loading: sessionLoading } = useSession();
  const [stores, setStores] = useState<OwnedStoreSummary[]>([]);
  const [loading, setLoading] = useState(enabled);
  // The store that was picked when `stores` was read from the server, or
  // undefined while it's only from memory (see resolveActiveStore).
  const [readFor, setReadFor] = useState<string | null | undefined>(undefined);
  const [version, setVersion] = useState(0);

  const reread = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    window.addEventListener(STORES_CHANGED, reread);
    return () => window.removeEventListener(STORES_CHANGED, reread);
  }, [reread]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user || !enabled) {
      setStores([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setReadFor(undefined);
    const pickedNow = savedActiveStore(user.id);
    // Last-known stores first (instant, and offline); the fetch refreshes them.
    const key = `stores:${user.id}`;
    const cached = recall<OwnedStoreSummary[]>(key);
    if (cached) {
      setStores(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    // The pick is part of the question: a list asked for before a store was
    // picked can't say whether that store exists (resolveActiveStore).
    void storesRead
      .read(`${user.id}|${pickedNow ?? ""}`, () => fetchStores(user.id))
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
        setReadFor(pickedNow);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, sessionLoading, enabled, version]);

  return { stores, loading, readFor, reread };
}

/** The store every /store/* screen should read and write: the one picked in
 *  the store switcher (lib/active-store.ts, remembered between visits), else
 *  the account's oldest. Every component using this sees a switch at once, and
 *  authedFetch tells the server the same store. */
export function useActiveStore(enabled = true) {
  const { user } = useSession();
  const userId = user?.id ?? null;
  const { stores, loading: storesLoading, readFor, reread } = useOwnStores(enabled);
  const picked = useSyncExternalStore(
    onActiveStoreChange,
    () => (userId ? savedActiveStore(userId) : null),
    () => null,
  );
  const { store, pending, stale } = resolveActiveStore(stores, picked, readFor);

  // Picked something this list was read too early to know about: read it again.
  const outdated = pending && readFor !== undefined;
  useEffect(() => {
    if (outdated) reread();
  }, [outdated, reread]);

  // The picked store is gone (deleted, or handed to someone else): forget it,
  // or every request would keep naming a store the server refuses.
  const forget = stale && !storesLoading;
  useEffect(() => {
    if (forget) clearActiveStore();
  }, [forget]);

  // Never switched: this tab is on their oldest store, and stays there even if
  // another tab picks a different one.
  const pin = !picked && readFor !== undefined && userId && store ? store.id : null;
  useEffect(() => {
    if (pin && userId) pinTab(userId, pin);
  }, [pin, userId]);

  const setActiveId = useCallback(
    (id: string) => {
      if (userId) saveActiveStore(userId, id);
    },
    [userId],
  );

  return {
    store,
    storeId: store?.id ?? null,
    stores,
    loading: storesLoading || (enabled && pending),
    setActiveId,
  };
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

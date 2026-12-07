import { useEffect, useState } from "react";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { useStorefrontSeed } from "@/lib/storefront-seed";

/** A store's handle (store_username), for building its address. A public
 *  storefront already has it (StorefrontDataContext); the seller's preview
 *  fetches it. Loaded ahead of time so a Share tap can open the share sheet at
 *  once -- iOS refuses one that waits on the network after the tap. */
export function useStoreHandle(storeId: string | null | undefined): string | null {
  const seeded = useStorefrontSeed(storeId)?.store.store_username ?? null;
  const [fetched, setFetched] = useState<string | null>(null);

  useEffect(() => {
    if (seeded || !storeId) return;
    let cancelled = false;
    void supabase
      .from("stores")
      .select("store_username")
      .eq("id", storeId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setFetched(data?.store_username ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [storeId, seeded]);

  return seeded ?? fetched;
}

import { useEffect, useState } from "react";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { useActiveStoreId } from "@/hooks/use-own-store";

// Whether the store they're in has any posts or drafts at all -- the thing
// "Link content" on a product depends on. A seller with nothing posted yet
// can't link anything, so the product form stops asking them to.

let cached: { storeId: string; has: boolean } | null = null;

/** true / false once known, null while loading or signed out. */
export function useHasOwnContent(): boolean | null {
  const { storeId } = useActiveStoreId();
  const [has, setHas] = useState<boolean | null>(
    cached && storeId && cached.storeId === storeId ? cached.has : null,
  );

  useEffect(() => {
    if (!storeId) return;
    let cancelled = false;
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("store_id", storeId)
      .in("status", ["published", "draft"])
      .then(({ count, error }) => {
        if (cancelled) return;
        // Unknown on error: keep asking rather than wave it through.
        if (error) {
          console.error("useHasOwnContent", error);
          return;
        }
        cached = { storeId, has: (count ?? 0) > 0 };
        setHas(cached.has);
      });
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  return has;
}

// Set when the seller opens Link content and finds it empty. The checklist
// row only ticks after that look -- it is never pre-ticked -- so they see
// where linking lives before it's waved through. Session-long on purpose:
// the product form's sheets mount and unmount as the seller moves around.
let emptyContentSeen = false;

export function markEmptyContentSeen() {
  emptyContentSeen = true;
}

export function hasSeenEmptyContent(): boolean {
  return emptyContentSeen;
}

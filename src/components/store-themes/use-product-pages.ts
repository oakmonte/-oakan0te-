import { useCallback, useEffect, useRef, useState } from "react";
import { loadProductPage, type PreviewTile } from "./storefront-catalog";

type Loaded = { key: string; products: PreviewTile[]; total: number };

/** All of a store's products on sale, a page at a time, narrowed to `query`
 *  when there is one. `storeId` null loads nothing. */
export function useProductPages(storeId: string | null, query = "", waitMs = 0) {
  const key = `${storeId}|${query.trim().toLowerCase()}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(key);
  latest.current = key;

  useEffect(() => {
    if (!storeId) return;
    let cancelled = false;
    setFailed(false);
    setLoadingMore(false);
    const timer = setTimeout(() => {
      void loadProductPage(storeId, { query }).then((page) => {
        if (cancelled) return;
        if (page) setLoaded({ key, ...page });
        else setFailed(true);
      });
    }, waitMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `key` is storeId and query, without the spaces and capitals that don't matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, waitMs, attempt]);

  const current = loaded?.key === key ? loaded : null;

  const loadMore = useCallback(async () => {
    if (!storeId || !current || loadingMore || current.products.length >= current.total) return;
    setLoadingMore(true);
    setFailed(false);
    const page = await loadProductPage(storeId, { query, from: current.products.length });
    if (latest.current !== key) return; // they've typed something else since
    setLoadingMore(false);
    if (!page) {
      setFailed(true);
      return;
    }
    setLoaded((was) => {
      if (was?.key !== key) return was;
      // Something listed or sold meanwhile shifts the pages by one.
      const have = new Set(was.products.map((p) => p.id));
      const fresh = page.products.filter((p) => !have.has(p.id));
      return {
        key,
        products: [...was.products, ...fresh],
        // Nothing came back: that was the end, whatever the count says.
        total: page.products.length === 0 ? was.products.length : page.total,
      };
    });
  }, [storeId, query, key, current, loadingMore]);

  return {
    /** null until the first page is here. */
    products: current?.products ?? null,
    total: current?.total ?? 0,
    hasMore: !!current && current.products.length < current.total,
    failed,
    loadingMore,
    loadMore,
    retry: useCallback(() => setAttempt((n) => n + 1), []),
  };
}

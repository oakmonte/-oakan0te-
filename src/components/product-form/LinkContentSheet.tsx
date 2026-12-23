import { useEffect, useState, type CSSProperties } from "react";
import { useMotionValue } from "framer-motion";
import { PageSheet } from "@/components/PageSheet";
import { Check, ImageIcon, Play, X } from "lucide-react";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { useSession } from "@/hooks/use-session";
import { useActiveStoreId } from "@/hooks/use-own-store";
import { markEmptyContentSeen } from "@/lib/own-content";
import { ProfileTabStrip } from "@/components/profile/ProfileTabStrip";
import { TabPager } from "@/components/profile/TabPager";
import { PERSONAL_TABS } from "@/components/profile/profile-tabs";

// Product-side counterpart to LinkProductsSheet.tsx (the post-side "link
// products" sheet) — both write to post_product_tags, so a link made here
// shows up immediately over there (the post reads as already tagged with
// this product) and vice versa. Laid out like the seller's own profile: the
// same two-icon tab strip (posts, drafts), swiped side to side, over the same
// 3-column grid of thumbnails -- tap a tile to link or unlink it. Posts and
// drafts stay two separate pages, on purpose: they're different things to a
// seller (one's live, one isn't) and mixing them reads as one pile.
type Row = {
  id: string;
  caption: string | null;
  media_url: string;
  thumbnail_url: string | null;
  media_type: string | null;
};

// Posts, then drafts: the same order as the profile's own strip.
const PAGES = PERSONAL_TABS.filter((t) => t.key === "posts" || t.key === "drafts");

export function LinkContentSheet({
  linkedIds,
  onChange,
  onClose,
}: {
  linkedIds: string[];
  onChange: (ids: string[]) => void;
  onClose: () => void;
}) {
  const { user, loading: sessionLoading } = useSession();
  // Only this store's: a product and the video showing it share a store.
  const { storeId, loading: storeLoading } = useActiveStoreId();
  const [posts, setPosts] = useState<Row[] | null>(null);
  const [drafts, setDrafts] = useState<Row[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set(linkedIds));
  const [tab, setTab] = useState(0);
  const pagerX = useMotionValue(0);
  const [pageWidth, setPageWidth] = useState(0);

  useEffect(() => {
    if (sessionLoading || storeLoading) return;
    if (!user || !storeId) {
      setPosts([]);
      setDrafts([]);
      return;
    }
    let cancelled = false;

    supabase
      .from("posts")
      .select("id, caption, media_url, thumbnail_url, media_type")
      .eq("user_id", user.id)
      .eq("store_id", storeId)
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) console.error("LinkContentSheet: failed to load posts", error);
        setPosts(data ?? []);
      });

    supabase
      .from("posts")
      .select("id, caption, media_url, thumbnail_url, media_type")
      .eq("user_id", user.id)
      .eq("store_id", storeId)
      .eq("status", "draft")
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) console.error("LinkContentSheet: failed to load drafts", error);
        setDrafts(data ?? []);
      });

    return () => {
      cancelled = true;
    };
  }, [user, sessionLoading, storeId, storeLoading]);

  // Nothing posted or drafted: the checklist may tick Link content once the
  // seller has looked in here and seen that for themselves.
  useEffect(() => {
    if (posts && drafts && posts.length === 0 && drafts.length === 0) markEmptyContentSeen();
  }, [posts, drafts]);

  // The parent's onChange runs here, not inside a state updater: React runs
  // updaters while rendering this sheet, and setting the form's state from
  // there is an update during another component's render.
  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
    onChange([...next]);
  }

  const loading = sessionLoading || posts === null || drafts === null;
  const hasNothing = !loading && (posts?.length ?? 0) === 0 && (drafts?.length ?? 0) === 0;

  return (
    <PageSheet
      onClose={onClose}
      className="sheet-column bg-white flex flex-col animate-in fade-in slide-in-from-bottom-6 duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)]"
    >
      <div className="sticky top-0 z-20 shrink-0 bg-white/95 backdrop-blur border-b border-gray-300 px-4 h-14 flex items-center justify-between">
        <button
          onClick={onClose}
          type="button"
          aria-label="Close"
          className="-ml-2 flex h-11 w-11 items-center justify-center"
        >
          <X size={20} className="text-gray-500" />
        </button>
        <span className="font-semibold text-[15px] absolute left-1/2 -translate-x-1/2">
          Link content
        </span>
        <button
          onClick={onClose}
          type="button"
          className="-mr-2 flex h-11 items-center px-3 text-[15px] font-semibold text-gray-900"
        >
          {selected.size > 0 ? `Done (${selected.size})` : "Done"}
        </button>
      </div>

      {loading ? (
        <p className="py-16 text-center text-sm text-gray-400">Loading…</p>
      ) : hasNothing ? (
        // Nothing to link to yet — the seller can just leave, not get
        // funneled into making a post from inside the product form.
        <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
          <ImageIcon size={28} className="text-gray-300" />
          <p className="text-sm text-gray-400">
            No posts or drafts yet. Make one first, then come back to link it here.
          </p>
        </div>
      ) : (
        // The profile's tab icons are drawn in a light-on-dark token; this
        // sheet is light, so the token is set dark here for the strip only.
        <div
          className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-8"
          style={{ "--color-chat-text": "#0a0a0a" } as CSSProperties}
        >
          <div className="border-b border-gray-300">
            <ProfileTabStrip
              activeTab={PAGES[tab].key}
              onSelect={(key) =>
                setTab(
                  Math.max(
                    0,
                    PAGES.findIndex((t) => t.key === key),
                  ),
                )
              }
              pagerX={pagerX}
              pageWidth={pageWidth}
              tabs={PAGES}
            />
          </div>
          <TabPager
            index={tab}
            count={PAGES.length}
            onIndexChange={setTab}
            x={pagerX}
            onPageWidth={setPageWidth}
            minHeight="60dvh"
          >
            {[
              <ContentGrid
                key="posts"
                rows={posts ?? []}
                selected={selected}
                onToggle={toggle}
                emptyCopy="No published posts yet."
              />,
              <ContentGrid
                key="drafts"
                rows={drafts ?? []}
                selected={selected}
                onToggle={toggle}
                emptyCopy="No drafts yet."
              />,
            ]}
          </TabPager>
        </div>
      )}
    </PageSheet>
  );
}

/** The profile's grid: 3 columns of 3:4 thumbnails with hairline gaps. A
 *  chosen tile is dimmed with a filled tick (black, like every selected state
 *  in this form), readable across the grid, and the whole tile is the tap
 *  target. */
function ContentGrid({
  rows,
  selected,
  onToggle,
  emptyCopy,
}: {
  rows: Row[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  emptyCopy: string;
}) {
  if (rows.length === 0) {
    return <p className="px-4 py-16 text-center text-sm text-gray-400">{emptyCopy}</p>;
  }
  return (
    <div className="grid grid-cols-3 gap-0.5">
      {rows.map((row) => {
        const isSelected = selected.has(row.id);
        const isVideo = row.media_type === "video";
        return (
          <button
            key={row.id}
            type="button"
            onClick={() => onToggle(row.id)}
            aria-pressed={isSelected}
            aria-label={row.caption?.trim() || "Untitled post"}
            className="oak-motion-control relative aspect-[3/4] overflow-hidden bg-gray-100 active:scale-[0.97]"
          >
            <img
              src={row.thumbnail_url ?? row.media_url}
              alt=""
              loading="lazy"
              className="h-full w-full object-cover"
            />
            {isVideo && (
              <span className="absolute bottom-2 left-2 flex h-5 w-5 items-center justify-center rounded-full bg-black/55">
                <Play size={9} className="ml-px text-white" fill="white" />
              </span>
            )}
            {isSelected && <span className="absolute inset-0 bg-black/35" />}
            <span
              className={`absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full border-2 transition-colors duration-200 ${
                isSelected ? "border-white bg-black" : "border-white/90 bg-black/20"
              }`}
            >
              {isSelected && (
                <Check size={15} strokeWidth={3} className="text-white oak-motion-pop" />
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

import { BLANK_IMAGE } from "@/lib/blank-image";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ImgHTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { useOneTimeHint } from "@/hooks/use-one-time-hint";
import { createPortal } from "react-dom";

// Fetched on the first tap of the share plane: the sheet plus the offline
// download engine behind it are ~18 KB that most sessions never open.
const PostShareSheet = lazy(() =>
  import("@/components/feed/PostShareSheet").then((m) => ({ default: m.PostShareSheet })),
);
const CoverPickerSheet = lazy(() => import("@/components/camera/CoverPickerSheet"));
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from "framer-motion";
import {
  Heart,
  MessageCircle,
  Bookmark,
  Send,
  MoreHorizontal,
  ShoppingBag,
  Plus,
  Check,
  Play,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Link2,
  MapPin,
  Music,
  ChevronUp,
  Forward,
} from "lucide-react";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { authedFetch } from "@/lib/authed-fetch";
import type { Tables } from "@/lib/integrations/my-supabase/types";
import { useSession } from "@/hooks/use-session";
import { CommentSheet } from "@/components/feed/CommentSheet";
import { SaveToast } from "@/components/feed/SaveToast";
import { LinkProductsSheet } from "@/components/feed/LinkProductsSheet";
import { useBagToast } from "@/components/cart/BagToast";
import { addProductsToCart } from "@/lib/cart-quote";
import { claimMediaSession, releaseMediaSession } from "@/lib/media-session";
import { useLockedBanner } from "@/components/LockedBanner";
import { BagPlus } from "@/components/icons/BagPlus";

// Bare icons over the media — no chip behind them and no drop shadow either.
// The shadow was there so they'd survive a light photo, but it read as grubby
// on everything else; they're plain white now, per the reference.

// Snap back from a swipe that didn't go far enough to dismiss.
const SETTLE_SPRING = { type: "spring" as const, stiffness: 400, damping: 40 };

export type FeedScope =
  | { type: "for-you" }
  | { type: "following"; viewerId: string }
  /** `storeId` narrows it to one of their stores (a store profile's grid). */
  | { type: "user"; userId: string; status: "published" | "draft"; storeId?: string }
  /** One store's published posts as a feed rather than a profile viewer:
   *  the storefront's Home tab. */
  | { type: "author"; storeId: string }
  /** The published posts that link one product: a storefront tile's
   *  "See related content". */
  | { type: "product"; productId: string };

export type TaggedProduct = {
  id: string;
  title: string;
  price: number | null;
  image: string | null;
};

/** The post currently filling the screen, reported up so a caller can show
 *  something about it beside the feed — Explore's Listed items tab reads this
 *  to list the products linked to whatever you're looking at. */
export type ActivePost = {
  id: string;
  tags: TaggedProduct[];
  /** Who posted it, for Explore's Profile tab. */
  authorUsername: string | null;
  /** A still of it, for a caller's blurred backdrop (the storefront feed). */
  backdrop?: string | null;
  /** Its media's width / height, once known -- so a caller can shape its
   *  frame to the post rather than letterbox it. */
  aspect?: number | null;
};

type FeedPost = Pick<
  Tables<"posts">,
  | "id"
  | "user_id"
  | "store_id"
  | "media_url"
  | "media_type"
  | "thumbnail_url"
  | "caption"
  | "location"
  | "audio_url"
  | "audio_name"
  | "audio_attribution"
> & {
  authorDisplayName: string | null;
  authorUsername: string | null;
  authorAvatar: string | null;
  authorIsFollowed: boolean;
  tags: TaggedProduct[];
  /** Every carousel item in order. Always at least one — a single-media post
   *  is a one-item carousel, so nothing downstream needs a special case. */
  media: { url: string; type: string; thumbnail: string | null }[];
};

const FEED_LIMIT = 30;

/** Sellers-only: there are no personal profiles, so no feed shows a person --
 *  no poster name, no follow, no likes/comments/wishlist -- and the rail's
 *  picture is always the store's (storePicture). Linked products aren't
 *  chipped onto the video either: Listed items is where they live.
 *  master-piece keeps all of it. */
const SOCIAL = false;

function scopeKey(scope: FeedScope): string {
  if (scope.type === "for-you") return "for-you";
  if (scope.type === "following") return `following:${scope.viewerId}`;
  if (scope.type === "author") return `author:${scope.storeId}`;
  if (scope.type === "product") return `product:${scope.productId}`;
  return `user:${scope.userId}:${scope.status}:${scope.storeId ?? ""}`;
}

/** Feeds already fetched (or on their way), per scope + viewer, for the life
 *  of the tab. A storefront starts its feed loading the moment it opens
 *  (prefetchStoreFeed), so tapping Home shows posts at once instead of
 *  starting the request then; going back to a feed shows it immediately and
 *  refreshes behind it. */
const feedCache = new Map<string, FeedPost[]>();
const feedInflight = new Map<string, Promise<FeedPost[]>>();

function loadFeed(scope: FeedScope, viewerId: string | null): Promise<FeedPost[]> {
  const k = `${scopeKey(scope)}|${viewerId ?? ""}`;
  const pending = feedInflight.get(k);
  if (pending) return pending;
  const run = fetchFeed(scope, viewerId)
    .then((rows) => {
      feedCache.set(k, rows);
      return rows;
    })
    .finally(() => feedInflight.delete(k));
  feedInflight.set(k, run);
  return run;
}

// Kept so the warmed first video isn't garbage-collected before it's used.
const warmedVideos = new Map<string, HTMLVideoElement>();

/** Starts a store's feed loading before anyone opens it: the post list, then
 *  the first video's opening seconds, so it can play the moment Home is
 *  tapped. */
export function prefetchStoreFeed(storeId: string, viewerId: string | null) {
  void loadFeed({ type: "author", storeId }, viewerId)
    .then((rows) => {
      const first = rows[0]?.media[0];
      if (!first || first.type !== "video" || warmedVideos.has(first.url)) return;
      const v = document.createElement("video");
      v.muted = true;
      v.preload = "auto";
      v.src = first.url;
      v.load();
      warmedVideos.set(first.url, v);
    })
    .catch(() => undefined);
}

async function fetchFeed(scope: FeedScope, viewerId: string | null): Promise<FeedPost[]> {
  // public_profiles, not profiles: profiles' SELECT policy is auth.uid() = id,
  // so embedding it returns a row for your OWN posts and null for everybody
  // else's — which is why every other author showed up as "User" with a blank
  // avatar. The view exposes exactly the public columns, and posts_user_id_fkey
  // resolves against it.
  let query = supabase
    .from("posts")
    .select(
      "id, user_id, store_id, media_url, media_type, thumbnail_url, caption, location, audio_url, audio_name, audio_attribution, post_media(position, media_url, media_type, thumbnail_url), public_profiles(display_name, personal_username, avatar_url)",
    )
    .order("created_at", { ascending: false });

  if (scope.type === "product") {
    const { data: tagged } = await supabase
      .from("post_product_tags")
      .select("post_id")
      .eq("product_id", scope.productId);
    const taggedIds = (tagged ?? []).map((r) => r.post_id);
    if (taggedIds.length === 0) return [];
    query = query.in("id", taggedIds).eq("status", "published").limit(FEED_LIMIT);
  } else if (scope.type === "user") {
    // No limit for a single profile's grid — PostsGrid renders every post it
    // finds, and capping here meant tapping anything past the cap scrolled to
    // a post that wasn't in the feed and silently landed on the first one.
    query = query.eq("user_id", scope.userId).eq("status", scope.status);
    if (scope.storeId) query = query.eq("store_id", scope.storeId);
  } else if (scope.type === "author") {
    query = query.eq("store_id", scope.storeId).eq("status", "published").limit(FEED_LIMIT);
  } else {
    query = query.limit(FEED_LIMIT);
    query = query.eq("status", "published");
    if (scope.type === "following") {
      const { data: followRows } = await supabase
        .from("follows")
        .select("following_id")
        .eq("follower_id", scope.viewerId);
      const followingIds = (followRows ?? []).map((r) => r.following_id);
      if (followingIds.length === 0) return [];
      query = query.in("user_id", followingIds);
    }
  }

  const { data, error } = await query;
  if (error || !data) {
    console.error("PostFeed: failed to load posts", error);
    return [];
  }

  const postIds = data.map((p) => p.id);
  const tagsByPost = new Map<string, TaggedProduct[]>();
  if (postIds.length > 0) {
    const { data: tagRows } = await supabase
      .from("post_product_tags")
      .select("post_id, products(id, title, product_variants(price, main_image_url))")
      .in("post_id", postIds);
    for (const row of tagRows ?? []) {
      const p = row.products;
      if (!p) continue;
      const list = tagsByPost.get(row.post_id) ?? [];
      list.push({
        id: p.id,
        title: p.title ?? "Untitled",
        price: p.product_variants[0]?.price ?? null,
        image: p.product_variants[0]?.main_image_url ?? null,
      });
      tagsByPost.set(row.post_id, list);
    }
  }

  // "following" scope already implies every author here is followed; for
  // for-you/user scopes it isn't known yet, so check for real against the
  // same follows table rather than guessing.
  let followedAuthorIds = new Set<string>();
  if (scope.type === "following") {
    followedAuthorIds = new Set(data.map((p) => p.user_id));
  } else if (viewerId) {
    const authorIds = [...new Set(data.map((p) => p.user_id))];
    if (authorIds.length > 0) {
      const { data: followRows } = await supabase
        .from("follows")
        .select("following_id")
        .eq("follower_id", viewerId)
        .in("following_id", authorIds);
      followedAuthorIds = new Set((followRows ?? []).map((r) => r.following_id));
    }
  }

  return data.map((p) => ({
    id: p.id,
    user_id: p.user_id,
    store_id: p.store_id,
    media_url: p.media_url,
    media_type: p.media_type,
    thumbnail_url: p.thumbnail_url,
    caption: p.caption,
    location: p.location,
    audio_url: p.audio_url,
    audio_name: p.audio_name,
    audio_attribution: p.audio_attribution,
    authorDisplayName:
      p.public_profiles?.display_name ?? p.public_profiles?.personal_username ?? null,
    authorUsername: p.public_profiles?.personal_username ?? null,
    authorAvatar: p.public_profiles?.avatar_url ?? null,
    authorIsFollowed: followedAuthorIds.has(p.user_id),
    tags: tagsByPost.get(p.id) ?? [],
    // Sorted here rather than in the query: PostgREST can order an embedded
    // resource, but the generated types don't carry that through, and the
    // arrays are single digits.
    //
    // The fallback is what makes the expand migration safe — a post written
    // before post_media existed, or one whose child rows failed to load,
    // still renders as the one-item carousel its `posts` columns describe.
    media:
      (p.post_media ?? []).length > 0
        ? [...p.post_media]
            .sort((a, b) => a.position - b.position)
            .map((m) => ({
              url: m.media_url,
              type: m.media_type,
              thumbnail: m.position === 0 ? (p.thumbnail_url ?? m.thumbnail_url) : m.thumbnail_url,
            }))
        : [{ url: p.media_url, type: p.media_type, thumbnail: p.thumbnail_url }],
  }));
}

/** Real, shared post-feed engine: a full-bleed, vertically snap-scrolling
 *  feed backed by the `posts` table (RLS decides what a viewer actually gets
 *  back). Powers Explore's For You/Following tabs AND the profile grid's post
 *  viewer, so "swipe through real posts" only has one implementation.
 *
 *  `mode="embedded"` renders as a plain w-full/h-full block with no close
 *  button, for a caller (ExploreFeedOverlay) that already owns the
 *  fixed-position chrome around it. `mode="standalone"` (default) owns its
 *  own fixed full-screen overlay + close button, for a caller (PostsGrid)
 *  that has nothing like that already. Engagement icons (like/comment/save/
 *  share) are decoration, not wired up — there's no likes/comments schema
 *  yet, and a fake count would be worse than an honest do-nothing button. */
export function PostFeed({
  scope,
  initialPostId,
  onClose,
  mode = "standalone",
  asStore = false,
  onActivePost,
  onSwipePastEnd,
  storePicture,
  railOutside = false,
  loop = false,
}: {
  scope: FeedScope;
  /** A storefront's feed shows the store's picture on the rail, not the
   *  poster's personal one. */
  storePicture?: string | null;
  initialPostId?: string;
  onClose?: () => void;
  mode?: "embedded" | "standalone";
  /** Set by a surface where the viewer is acting as one of their stores
   *  (the store profile's own post viewer, once stores can post). Hides
   *  add-to-cart: a store is a seller identity, it doesn't buy. Browsing as
   *  yourself this stays false everywhere — you can buy from your own store. */
  asStore?: boolean;
  /** Wide screens: the side buttons sit beside the post, in a strip of their
   *  own, instead of over it. The post is drawn rounded, RAIL_OUTSIDE_W short
   *  of the feed's width. */
  railOutside?: boolean;
  /** Endless in spirit: after the last post comes a "back to the start" card
   *  rather than the end of the scroll. It used to draw every post twice and
   *  jump the scroll back a copy's height; with only a few posts the copies
   *  sat side by side, iOS ignores a scroll jump during a fling (so viewers
   *  landed on the duplicate), and it doubled the <video>s on the page. */
  loop?: boolean;
  /** Called with whichever post is currently filling the screen, including on
   *  every scroll to a new one. Explore uses it to keep its Listed items tab
   *  pointed at the post you were just looking at. */
  onActivePost?: (active: ActivePost) => void;
  /** A leftward swipe on a carousel already on its last slide -- Explore
   *  moves to its next tab, the same as a left swipe anywhere else. A
   *  carousel owns horizontal swipes, so this is its hand-off. */
  onSwipePastEnd?: () => void;
}) {
  const key = scopeKey(scope);
  const { user: viewer } = useSession();
  const viewerId = viewer?.id ?? null;
  const [posts, setPosts] = useState<FeedPost[] | null>(
    () => feedCache.get(`${key}|${viewerId ?? ""}`) ?? null,
  );
  const hasPosts = posts !== null && posts.length > 0;
  const containerRef = useRef<HTMLDivElement>(null);
  // Stable, so the card's "I'm on screen" effect doesn't re-run every render
  // of the feed.
  const handleActive = useCallback((active: ActivePost) => onActivePost?.(active), [onActivePost]);

  useEffect(() => {
    let cancelled = false;
    // A cached feed stays on screen while it refreshes.
    setPosts(feedCache.get(`${key}|${viewerId ?? ""}`) ?? null);
    loadFeed(scope, viewerId).then((rows) => {
      if (!cancelled) setPosts(rows);
    });
    return () => {
      cancelled = true;
    };
    // scope is re-derived into `key` above; that's the real dependency —
    // callers routinely pass a fresh scope object literal every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, viewerId]);

  useEffect(() => {
    if (!initialPostId || !posts) return;
    containerRef.current
      ?.querySelector(`[data-post-id="${initialPostId}"]`)
      ?.scrollIntoView({ block: "start" });
  }, [initialPostId, posts]);

  const looping = loop && !!posts && posts.length > 1;
  // An endless feed (Diadem, 2026-12-06: no "You're all caught up" card):
  // the posts repeat, one more round added whenever the viewer is within two
  // screens of the end. Each card mounts its video only near the screen, so
  // the repeats cost DOM, not decoders.
  const [rounds, setRounds] = useState(1);
  useEffect(() => {
    const el = containerRef.current;
    if (!looping || !el) return;
    const onScroll = () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < el.clientHeight * 2) {
        setRounds((r) => r + 1);
      }
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [looping]);

  // `relative` on the embedded shell matters: the inner layers are
  // `absolute inset-0`, and embedded mode has no `fixed` to position against.
  const shellClass =
    mode === "standalone"
      ? "fixed inset-0 z-[70] bg-black"
      : `relative w-full h-full overflow-hidden ${railOutside ? "" : "bg-black"}`;

  // Swipe RIGHT to dismiss.
  //
  // This used to be swipe-down, which meant every downward drag had to be
  // classified as either "scroll to the previous post" or "close the viewer" —
  // and the only thing separating them was where the scroller happened to be
  // resting. That's a coin flip from the viewer's point of view. Right is a
  // free axis here (the feed only ever scrolls vertically), so the two
  // gestures can't be confused: up/down always pages posts, right always
  // leaves.
  //
  // Still a NON-PASSIVE touchmove listener rather than pointer events: the
  // moment the browser decides a touch is a scroll it fires pointercancel and
  // stops delivering pointermove, so a gesture starting on a scrolling list
  // can never be picked up that way. preventDefault() on the first clearly
  // horizontal move stops the browser claiming it. Registered imperatively
  // because React attaches onTouchMove passively, where preventDefault() is a
  // no-op.
  const dismissX = useMotionValue(0);
  // Shrinks and rounds toward a card as it slides off, the way both references
  // do — the motion alone read as the page glitching rather than as the post
  // being put away. Opacity lives on the backdrop behind it, never on the
  // media itself (fading a photo looks like a broken render).
  const dismissScale = useTransform(dismissX, [0, 320], [1, 0.86]);
  const dismissRadius = useTransform(dismissX, [0, 120], [0, 26]);
  const backdropOpacity = useTransform(dismissX, [0, 320], [1, 0.35]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !onClose) return;

    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastT = 0;
    let velocity = 0;
    let tracking = false;
    let engaged = false;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      // A carousel that has been swiped past its first item owns the
      // rightward gesture — that swipe means "back one photo", not "leave the
      // post". At item 0 there is nothing left to go back to, so the dismiss
      // takes it, which is the same handover a nested scroller normally gets.
      const target = e.target as HTMLElement | null;
      const carousel = target?.closest?.("[data-post-carousel]") as HTMLElement | null;
      if (carousel && carousel.scrollLeft > 1) {
        tracking = false;
        return;
      }
      startX = lastX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      lastT = e.timeStamp;
      velocity = 0;
      tracking = true;
      engaged = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || e.touches.length !== 1) return;
      const x = e.touches[0].clientX;
      const dx = x - startX;
      const dy = e.touches[0].clientY - startY;

      // Direction lock, decided once on the first move big enough to have a
      // direction. Anything that isn't a clear rightward swipe — vertical, or
      // leftward — is handed straight back to native scrolling for the rest of
      // the gesture, so paging between posts is untouched.
      if (!engaged) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (dx <= 0 || Math.abs(dx) <= Math.abs(dy)) {
          tracking = false;
          return;
        }
        engaged = true;
      }

      const dt = e.timeStamp - lastT;
      if (dt > 0) velocity = ((x - lastX) / dt) * 1000;
      lastX = x;
      lastT = e.timeStamp;

      e.preventDefault();
      // 1:1 with the finger. A back-swipe that lags behind the thumb is the
      // thing that made the old gesture feel synthetic.
      dismissX.set(Math.max(0, dx));
    };

    const onTouchEnd = () => {
      if (engaged) {
        const travelled = lastX - startX;
        // A quarter of the screen, or a flick — the same deal every
        // swipe-back on the platform offers.
        if (travelled > el.clientWidth * 0.25 || velocity > 500) {
          // Carry it the rest of the way off-screen instead of cutting: an
          // instant unmount mid-gesture is what made this feel broken.
          animate(dismissX, el.clientWidth, { duration: 0.18, ease: "easeOut" }).then(() =>
            onClose(),
          );
        } else {
          animate(dismissX, 0, SETTLE_SPRING);
        }
      }
      tracking = false;
      engaged = false;
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
    // hasPosts: the scroller this attaches to only exists once posts have
    // loaded. Without it the effect ran on the first (loading) render, found
    // nothing, and never ran again -- swipe-to-close was dead in the
    // profile viewer.
  }, [onClose, dismissX, hasPosts]);

  // The page behind a full-screen viewer must not scroll under it — and
  // scrollIntoView below walks scrollable ANCESTORS, so without this opening
  // the viewer also dragged the profile page around behind it.
  useEffect(() => {
    if (mode !== "standalone") return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [mode]);

  // Declared before the early returns so the loading and empty states get it
  // too — the loading state used to be a black screen with no way out.
  const closeButton = onClose && (
    <button
      type="button"
      onClick={onClose}
      aria-label="Back"
      className="absolute z-20 flex items-center justify-center active:scale-90"
      style={{ top: "calc(env(safe-area-inset-top) + 12px)", left: 16 }}
    >
      <ChevronLeft size={26} className="text-white" />
    </button>
  );

  let body: ReactNode;
  if (posts === null) {
    body = (
      <div className={`${shellClass} flex items-center justify-center`}>
        {closeButton}
        <p className="text-[13px] text-white/40">Loading…</p>
      </div>
    );
  } else if (posts.length === 0) {
    body = (
      <div className={`${shellClass} flex flex-col items-center justify-center text-center px-8`}>
        {closeButton}
        <p className="text-[13px] text-white/50 max-w-[220px]">
          {scope.type === "following"
            ? "Follow people to see their posts here."
            : scope.type === "author"
              ? "No posted content yet."
              : scope.type === "product"
                ? "No videos link this product yet."
                : "Nothing to show yet."}
        </p>
      </div>
    );
  } else {
    body = (
      // Three nodes on purpose: a static backdrop that stays put and fades,
      // the shell that carries the dismiss transform, and the scroller.
      // Transforming the scroller itself (what this used to do) fights
      // scroll-snap and leaves the snap points offset mid-gesture.
      <div className={shellClass}>
        {!railOutside && (
          <motion.div className="absolute inset-0 bg-black" style={{ opacity: backdropOpacity }} />
        )}
        <motion.div
          className={`absolute inset-0 overflow-hidden ${railOutside ? "" : "bg-black"}`}
          style={{
            x: dismissX,
            scale: dismissScale,
            borderRadius: dismissRadius,
          }}
        >
          {closeButton}
          <div
            ref={containerRef}
            className="h-full w-full overflow-y-auto"
            // contain: at the first or last post the scroll stops here instead
            // of carrying on into the page behind (the whole site bouncing, or
            // iOS pull-to-refresh, mid-feed).
            style={{ scrollSnapType: "y mandatory", overscrollBehaviorY: "contain" }}
          >
            {(looping
              ? Array.from({ length: rounds }, (_, round) =>
                  posts.map((post) => ({ post, key: `${round}:${post.id}` })),
                ).flat()
              : posts.map((post) => ({ post, key: post.id }))
            ).map(({ post, key }) => (
              <FeedPostCard
                key={key}
                post={post}
                viewerId={viewerId}
                isProfileViewer={scope.type === "user"}
                storefront={scope.type === "author" || scope.type === "product"}
                storePicture={storePicture ?? null}
                overNav={mode === "embedded"}
                railOutside={railOutside}
                asStore={asStore}
                onActive={handleActive}
                onSwipePastEnd={onSwipePastEnd}
                onDeleted={() => {
                  // Every cached feed may hold it; they refetch on next open.
                  feedCache.clear();
                  setPosts((current) => current?.filter((p) => p.id !== post.id) ?? current);
                }}
              />
            ))}
          </div>
          {scope.type === "author" && posts.length > 1 && <ScrollHint scroller={containerRef} />}
        </motion.div>
      </div>
    );
  }

  // Portalled in standalone mode. It renders from inside PostsGrid, which now
  // lives inside the profile pager's transformed track — and a transformed
  // ancestor becomes the containing block for `position: fixed`, so the
  // overlay was being laid out against the track and dragged N screen-widths
  // off to the left with it. On the Posts tab (x = 0, no transform emitted) it
  // happened to look right, which is exactly the kind of bug that only shows
  // up on the Drafts tab.
  if (mode === "standalone" && typeof document !== "undefined") {
    return createPortal(body, document.body);
  }
  return <>{body}</>;
}

/** First visit to a store's feed: a floating up-arrow and "Swipe up to see
 *  more", so a buyer knows the feed scrolls. Once per device
 *  (useOneTimeHint), gone the moment they scroll or after a few seconds. */
function ScrollHint({ scroller }: { scroller: RefObject<HTMLDivElement | null> }) {
  const [visible, dismiss] = useOneTimeHint("storefront-feed-scroll");
  useEffect(() => {
    const el = scroller.current;
    if (!visible || !el) return;
    el.addEventListener("scroll", dismiss, { once: true, passive: true });
    return () => el.removeEventListener("scroll", dismiss);
  }, [visible, dismiss, scroller]);
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          className="pointer-events-none absolute inset-x-0 bottom-[30%] z-10 flex flex-col items-center gap-2 text-white"
          aria-live="polite"
        >
          <motion.span
            animate={{ y: [0, -14, 0] }}
            transition={{ duration: 1.3, repeat: Infinity, ease: "easeInOut" }}
            className="grid h-12 w-12 place-items-center rounded-full bg-black/35 backdrop-blur-sm"
          >
            <ChevronUp size={28} strokeWidth={2.4} />
          </motion.span>
          <span className="rounded-full bg-black/35 px-3 py-1 text-[13px] font-medium backdrop-blur-sm">
            Swipe up to see more
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** One item in the action rail: the icon, and the count beneath it.
 *
 *  Presses fire on POINTER DOWN, not click. A click on touch waits for the
 *  browser to rule out a scroll, a double tap and a long press before it
 *  dispatches — which is exactly the lag that made the heart look like it was
 *  thinking about it. Nothing here is destructive, so acting on contact is
 *  safe. `touchAction: manipulation` keeps the browser from holding the event
 *  back for a double-tap-to-zoom it will never get. */
/** True while `ref`'s video is on screen and should be playing but has no
 *  frames to show yet (first load, or stalled mid-play). Drives the spinner
 *  over the poster, so a slow connection reads as "loading", not as a
 *  broken black post. */
const NO_FRAME_GIVE_UP_MS = 10_000;

function useVideoBuffering(ref: RefObject<HTMLVideoElement | null>, active: boolean): boolean {
  const [buffering, setBuffering] = useState(true);
  // Only while it's actually trying to play: an autoplay the browser refused
  // (iOS Low Power Mode) leaves it paused with no data coming, and a spinner
  // there would spin forever over a video that will never load by itself.
  const [paused, setPaused] = useState(true);
  // No picture at all yet (no first frame): the spinner shows even while
  // "paused", which is how a video sits before its first frame arrives --
  // without this, a video post on a slow connection was just the blurred
  // backdrop ("frosted glass"). Given up after NO_FRAME_GIVE_UP_MS, so a
  // refused autoplay doesn't spin forever.
  const [noFrame, setNoFrame] = useState(true);
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (!active || !noFrame) return;
    setGaveUp(false);
    const t = setTimeout(() => setGaveUp(true), NO_FRAME_GIVE_UP_MS);
    return () => clearTimeout(t);
  }, [active, noFrame]);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const check = () => {
      setBuffering(v.readyState < 3);
      setNoFrame(v.readyState < 2);
    };
    const on = () => setBuffering(true);
    const off = () => setBuffering(false);
    const syncPaused = () => setPaused(v.paused);
    // The clock moving is the only proof that matters: the picture is
    // playing, whatever the events said. iOS Safari fires `stalled` when it
    // pauses the DOWNLOAD (it fetches in bursts), not playback, and can report
    // readyState 2 while playing smoothly -- with no `playing` event after,
    // since playback never stopped. That left the spinner over a video that
    // was streaming fine (2026-12-12). `stalled` isn't listened to any more.
    let lastTime = v.currentTime;
    const progressed = () => {
      if (v.currentTime === lastTime) return;
      lastTime = v.currentTime;
      if (!v.paused) {
        setBuffering(false);
        setNoFrame(false);
      }
    };
    v.addEventListener("waiting", on);
    v.addEventListener("timeupdate", progressed);
    v.addEventListener("playing", off);
    v.addEventListener("canplay", check);
    v.addEventListener("loadeddata", check);
    // A broken file shouldn't spin forever; the poster is what's left.
    const failed = () => {
      setBuffering(false);
      setNoFrame(false);
    };
    v.addEventListener("error", failed);
    v.addEventListener("play", syncPaused);
    v.addEventListener("pause", syncPaused);
    check();
    syncPaused();
    return () => {
      v.removeEventListener("waiting", on);
      v.removeEventListener("timeupdate", progressed);
      v.removeEventListener("playing", off);
      v.removeEventListener("canplay", check);
      v.removeEventListener("loadeddata", check);
      v.removeEventListener("error", failed);
      v.removeEventListener("play", syncPaused);
      v.removeEventListener("pause", syncPaused);
    };
  }, [ref]);
  return active && ((buffering && !paused) || (noFrame && !gaveUp));
}

/** A post photo that shows the loading spinner until it has arrived. Before,
 *  a slow photo left only the blurred backdrop on screen -- "frosted glass"
 *  with nothing to say it was still coming. `complete` covers a photo already
 *  in the cache, whose load event can fire before React attaches onLoad. */
function LoadingImg({
  onLoad,
  ...props
}: ImgHTMLAttributes<HTMLImageElement> & {
  onLoad?: (e: SyntheticEvent<HTMLImageElement>) => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (ref.current?.complete && ref.current.naturalWidth) setLoaded(true);
  }, [props.src]);
  return (
    <>
      <img
        ref={ref}
        {...props}
        onLoad={(e) => {
          setLoaded(true);
          onLoad?.(e);
        }}
        // A broken photo stops the spinner rather than spinning forever.
        onError={() => setLoaded(true)}
      />
      {!loaded && <BufferingSpinner />}
    </>
  );
}

function BufferingSpinner() {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span className="grid h-14 w-14 place-items-center rounded-full bg-black/40 backdrop-blur-sm">
        <Loader2 size={28} className="animate-spin text-white" />
      </span>
    </div>
  );
}

type TapHandlers = {
  onPointerDown: (e: ReactPointerEvent) => void;
  onPointerUp: (e: ReactPointerEvent) => void;
};

/** A post's carousel: horizontal snap-scroll. The dots and the "2/4" count
 *  are drawn by the card (they sit with the caption and the top chrome), fed
 *  by onIndexChange.
 *
 *  Native scrolling rather than a hand-built pager, for the same reason the
 *  video editor's timeline scrubs by scrolling — momentum, rubber-banding and
 *  sub-pixel tracking already exist and are better than a reimplementation.
 *  `data-post-carousel` is what the swipe-to-dismiss handler looks for when
 *  deciding whether a rightward swipe belongs to this or to the feed.
 *
 *  It takes the card's tap handlers itself: the card's full-size tap layer
 *  used to sit ON TOP of the carousel, so every swipe landed on that layer
 *  and the carousel never moved. Taps still pause and double-tap still
 *  likes; a swipe turns into a scroll, which cancels the pointer, so it never
 *  counts as a tap.
 *
 *  Items are laid out with `contain` in the profile viewer: a carousel is
 *  very often a mix of shapes, and cropping each one to fill a 9:16 frame is
 *  how you lose the top of somebody's outfit. */
function PostCarousel({
  media,
  fit,
  playing,
  tap,
  onIndexChange,
  activeVideoRef,
  onSwipePastEnd,
}: {
  media: { url: string; type: string; thumbnail: string | null }[];
  fit: string;
  /** The card is on screen and not paused: the visible slide's video plays. */
  playing: boolean;
  tap: TapHandlers;
  onIndexChange: (index: number) => void;
  /** Set to the visible slide's <video> (null on a photo), so the card's tap
   *  handler can start it directly. */
  activeVideoRef: { current: HTMLVideoElement | null };
  onSwipePastEnd?: () => void;
}) {
  // Where a touch started, and whether the carousel was already at its last
  // slide then -- only a swipe that STARTS there counts as "past the end",
  // never one that merely arrives at it.
  const pastEndStart = useRef<{ x: number; y: number; atEnd: boolean } | null>(null);
  const [index, setIndex] = useState(0);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef<(HTMLVideoElement | null)[]>([]);

  const handleScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el || el.clientWidth === 0) return;
    const next = Math.min(
      media.length - 1,
      Math.max(0, Math.round(el.scrollLeft / el.clientWidth)),
    );
    setIndex((cur) => (cur === next ? cur : next));
  }, [media.length]);

  useEffect(() => onIndexChange(index), [index, onIndexChange]);

  // Only the visible slide's video plays; the rest pause and rewind, so
  // swiping back to one starts it over.
  useEffect(() => {
    activeVideoRef.current = videoRefs.current[index] ?? null;
    videoRefs.current.forEach((v, i) => {
      if (!v) return;
      if (i === index && playing) {
        void v.play().catch(() => {});
      } else {
        v.pause();
        if (i !== index) v.currentTime = 0;
      }
    });
  }, [index, playing, activeVideoRef]);

  // A mouse can't swipe: on a computer (hover + fine pointer) arrows step
  // through the photos. Phones never see them and keep the swipe.
  const step = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth, behavior: "smooth" });
  };
  const arrow =
    "absolute top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition-[transform,background-color] duration-150 hover:bg-black/60 active:scale-95 [@media(hover:hover)_and_(pointer:fine)]:grid";

  return (
    <>
      <div
        ref={scrollerRef}
        data-post-carousel
        onScroll={handleScroll}
        onPointerDown={tap.onPointerDown}
        onPointerUp={tap.onPointerUp}
        onTouchStart={(e) => {
          const el = e.currentTarget;
          pastEndStart.current = {
            x: e.touches[0].clientX,
            y: e.touches[0].clientY,
            atEnd: el.scrollLeft >= el.scrollWidth - el.clientWidth - 2,
          };
        }}
        onTouchEnd={(e) => {
          const start = pastEndStart.current;
          pastEndStart.current = null;
          if (!start?.atEnd || !onSwipePastEnd) return;
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = e.changedTouches[0].clientY - start.y;
          if (dx < -60 && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipePastEnd();
        }}
        className="no-scrollbar absolute inset-0 flex overflow-x-auto overflow-y-hidden"
        style={{ scrollSnapType: "x mandatory", overscrollBehaviorX: "contain" }}
      >
        {media.map((item, i) => (
          <div
            key={`${item.url}-${i}`}
            className="relative h-full w-full shrink-0"
            style={{ scrollSnapAlign: "start", scrollSnapStop: "always" }}
          >
            {item.type === "video" ? (
              <CarouselVideo
                item={item}
                fit={fit}
                active={i === index && playing}
                videoRef={(el) => {
                  videoRefs.current[i] = el;
                }}
              />
            ) : (
              <LoadingImg
                src={item.url}
                alt=""
                draggable={false}
                // The first two are worth fetching now (the one on screen and
                // the one a swipe reveals); the rest load as they come up.
                loading={i < 2 ? "eager" : "lazy"}
                className={`h-full w-full select-none ${fit}`}
                // Uncovered by the tap layer now, so a long press would open
                // iOS's image preview / Android's "Download image" menu.
                style={{ WebkitTouchCallout: "none" }}
              />
            )}
          </div>
        ))}
      </div>
      {index > 0 && (
        <button
          type="button"
          aria-label="Previous photo"
          onClick={(e) => {
            e.stopPropagation();
            step(-1);
          }}
          className={`${arrow} left-3`}
        >
          <ChevronLeft size={20} />
        </button>
      )}
      {index < media.length - 1 && (
        <button
          type="button"
          aria-label="Next photo"
          onClick={(e) => {
            e.stopPropagation();
            step(1);
          }}
          className={`${arrow} right-3`}
        >
          <ChevronRight size={20} />
        </button>
      )}
    </>
  );
}

function CarouselVideo({
  item,
  fit,
  active,
  videoRef,
}: {
  item: { url: string; thumbnail: string | null };
  fit: string;
  active: boolean;
  videoRef: (el: HTMLVideoElement | null) => void;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const buffering = useVideoBuffering(ref, active);
  return (
    <>
      <video
        ref={(el) => {
          ref.current = el;
          videoRef(el);
        }}
        src={item.url}
        poster={item.thumbnail ?? undefined}
        loop
        muted
        playsInline
        disablePictureInPicture
        disableRemotePlayback
        preload="metadata"
        className={`h-full w-full select-none ${fit}`}
        style={{ WebkitTouchCallout: "none" }}
      />
      {buffering && <BufferingSpinner />}
    </>
  );
}

/** "2/4" in the top corner and a dot per slide above the caption, as on
 *  TikTok. Rendered by the card so they sit with its own chrome. */
function CarouselCount({ index, total, top }: { index: number; total: number; top: string }) {
  return (
    <span
      className="pointer-events-none absolute right-4 z-10 rounded-full bg-black/45 px-2.5 py-1 text-[12px] font-semibold tabular-nums text-white backdrop-blur-sm"
      style={{ top }}
    >
      {index + 1}/{total}
    </span>
  );
}

function CarouselDots({ index, total }: { index: number; total: number }) {
  return (
    // The caption block is inset 16px left and 72px right (the rail), so its
    // centre is 28px left of the screen's; shifted back to screen centre.
    <div className="pointer-events-none mb-2.5 flex translate-x-[28px] justify-center gap-1.5">
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={`h-1.5 w-1.5 rounded-full transition-colors duration-200 ${
            i === index ? "bg-white" : "bg-white/40"
          }`}
        />
      ))}
    </div>
  );
}

/** Width of the side-button strip when it sits beside the post. */
export const RAIL_OUTSIDE_W = 76;

/** The post's picture layers. Normally just the card's own; with the rail
 *  outside they're a rounded box that stops short of the strip. */
function MediaBox({ outside, children }: { outside: boolean; children: ReactNode }) {
  if (!outside) return <>{children}</>;
  return (
    <div
      className="absolute inset-y-0 left-0 overflow-hidden rounded-[32px] bg-neutral-950 shadow-[0_24px_80px_rgba(0,0,0,0.6)] ring-1 ring-white/10"
      style={{ right: RAIL_OUTSIDE_W }}
    >
      {children}
    </div>
  );
}

function RailAction({
  label,
  count,
  caption,
  pressed,
  onPress,
  children,
}: {
  label: string;
  count?: number;
  /** Words under the icon ("Likes", "Cart") instead of a number. */
  caption?: string;
  pressed?: boolean;
  onPress?: () => void;
  children: ReactNode;
}) {
  // Fires on click, not pointer-down. Pointer-down meant a scroll that
  // happened to start with a thumb on the rail liked or saved the post on its
  // way past; a click only lands when the finger lifts without having moved,
  // and `touch-action: manipulation` already removes the old tap delay.
  //
  // The button is a 48px-wide column so the hit area is a comfortable thumb
  // target even though the icon is 28px, and the shadows keep the white icon
  // and count legible over a bright photo, where there's no scrim behind them.
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      onClick={onPress}
      style={{ touchAction: "manipulation", WebkitTapHighlightColor: "transparent" }}
      className="flex w-12 flex-col items-center gap-1 py-1.5 select-none active:scale-90 transition-transform duration-100 [&_svg]:drop-shadow-[0_1px_3px_rgba(0,0,0,0.45)]"
    >
      {children}
      {count !== undefined && (
        <span className="text-[12px] font-semibold leading-none tabular-nums [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]">
          {formatCount(count)}
        </span>
      )}
      {caption && (
        <span className="text-[11px] font-semibold leading-none [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]">
          {caption}
        </span>
      )}
    </button>
  );
}

function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

function FeedPostCard({
  post,
  viewerId,
  isProfileViewer,
  storefront,
  storePicture,
  overNav,
  railOutside,
  asStore,
  onActive,
  onSwipePastEnd,
  onDeleted,
}: {
  /** The owner deleted this post from its "..." options. */
  onDeleted?: () => void;
  railOutside: boolean;
  post: FeedPost;
  /** A storefront's Home feed (the "author" scope): the social actions go. */
  storefront: boolean;
  storePicture: string | null;
  onSwipePastEnd?: () => void;
  /** True when the app's floating BottomNav pill is drawn over this feed
   *  (Explore, embedded mode). The rail and caption then sit above the pill
   *  instead of underneath it. */
  overNav: boolean;
  viewerId: string | null;
  /** Fired when this card becomes the one on screen. */
  onActive: (active: ActivePost) => void;
  /** True when this feed is a profile grid's post viewer rather than the home
   *  feed. The "more" menu is scoped to that view: in the home feed your own
   *  post is just another post in the stream and still gets the share plane. */
  isProfileViewer: boolean;
  /** True when the viewer is acting as a store rather than as a person.
   *  Stores don't buy, so the add-to-cart bag is hidden. */
  asStore: boolean;
}) {
  const navigate = useNavigate();
  const cardRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // The post's own shape, read off the media as it loads.
  const [aspect, setAspect] = useState<number | null>(null);
  // A post shown whole in a box of a different shape leaves empty bands at its
  // sides; the rail and caption shift in by that much so they sit ON the post.
  const [sideInset, setSideInset] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  // Every video in this feed is muted, so a post's chosen sound is the only
  // audio the app ever produces — and the first one is therefore the one
  // autoplay policy blocks. Tracked rather than ignored: a blocked track has
  // to become something the viewer can tap, not silence with no explanation.
  const [audioBlocked, setAudioBlocked] = useState(false);
  // Two separate ideas, deliberately not one `playing` flag: `onScreen` is
  // whether this card is the one being looked at, `userPaused` is whether the
  // viewer deliberately stopped it. Only the second should ever show the pause
  // glyph, and only the second should survive a scroll away and back.
  const [onScreen, setOnScreen] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [following, setFollowing] = useState(post.authorIsFollowed);
  const [followPending, setFollowPending] = useState(false);
  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(false);
  const [toastOpen, setToastOpen] = useState(false);
  const [burst, setBurst] = useState(0);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  // "never" until the first tap, so the lazy sheet isn't fetched for a post
  // nobody shares; after that it stays mounted and animates open/closed.
  const [share, setShare] = useState<"never" | "open" | "closed">("never");
  // The caption as last saved from the options sheet (post.caption until then).
  const [caption, setCaption] = useState(post.caption);
  const [coverOpen, setCoverOpen] = useState(false);
  const [coverOverride, setCoverOverride] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { toast: bagToast, showBagToast } = useBagToast();
  const { banner: lockedBanner, showLocked } = useLockedBanner();
  // Local so linking a product updates the chips under the caption straight
  // away — the feed's post list is fetched once and isn't refetched on a
  // link, and re-running the whole query to move one chip would jump the
  // scroller off the post you're standing on.
  const [tags, setTags] = useState<TaggedProduct[]>(post.tags);
  // One lookup at a time: a second tap mid-request would add everything twice.
  const addingToBag = useRef(false);
  async function addTaggedToBag() {
    if (tags.length === 0) {
      showBagToast({
        title: "Nothing tagged here",
        detail: "This post has no pieces linked to it yet.",
      });
      return;
    }
    if (addingToBag.current) return;
    addingToBag.current = true;
    try {
      const r = await addProductsToCart(tags.map((t) => t.id));
      const skipped = r.unavailable + r.atLimit;
      if (r.added === 0) {
        showBagToast({
          title:
            r.atLimit > 0 && r.unavailable === 0 ? "Already in your cart" : "Couldn't add these",
          detail:
            r.atLimit > 0 && r.unavailable === 0
              ? "You already have as many as you can add."
              : "The pieces on this post are sold out or no longer listed.",
          viewBag: r.atLimit > 0,
        });
        return;
      }
      const details = [
        r.needChoice > 0 &&
          `Pick ${r.needChoice === 1 ? "a size" : "sizes"} in your cart before checkout.`,
        skipped > 0 && `${skipped} couldn't be added.`,
      ].filter(Boolean);
      showBagToast({
        title: r.added === 1 ? "Added to your cart" : `Added ${r.added} pieces to your cart`,
        detail: details.join(" ") || undefined,
        image: tags[0]?.image ?? null,
        viewBag: true,
      });
    } catch {
      showBagToast({
        title: "Couldn't add to your cart",
        detail: "Check your connection and try again.",
      });
    } finally {
      addingToBag.current = false;
    }
  }
  const [slide, setSlide] = useState(0);
  const isCarousel = post.media.length > 1;
  const carouselVideoRef = useRef<HTMLVideoElement | null>(null);
  const isOwnPost = viewerId === post.user_id;
  const isVideo = post.media_type === "video";
  // What's on screen right now: in a carousel, the visible slide, not item 0.
  const currentIsVideo = isCarousel ? post.media[slide]?.type === "video" : isVideo;
  // A sound chosen on the publish screen. It plays INSTEAD of the media's own
  // audio — the media is muted either way — so no post ever plays two things
  // at once, and a photo carousel can carry a track without being a video.
  const hasAudio = !!post.audio_url;
  // A post from the video editor carries its track INSIDE the MP4, so it has a
  // credit and no `audio_url`. The credit line is a licence condition and does
  // not care which of the two the post is — only the autoplay prompt does,
  // because there is no second source to unblock.
  const showsSoundLine = hasAudio || !!post.audio_attribution || !!post.audio_name;
  // The owner-only management surface: link products, and the "more" menu.
  const isOwnerView = isOwnPost && isProfileViewer;
  // The profile viewer shows each post at its own aspect ratio; Explore's
  // feed fills the screen. See the backdrop below.
  // The storefront feed too: a seller's post shown whole, never cropped at
  // the edges (cropping loses what's at the edge and blows up what's left).
  // TikTok's rule: media close to a phone's shape (2:3 or taller) fills the
  // screen, a little cropped at the sides; anything wider sits whole on
  // black. Before, storefront and profile posts were always contained, so a
  // 9:16 video on a taller phone got black bars above and below.
  const fitContain = (isProfileViewer || storefront) && !(aspect !== null && aspect <= 2 / 3);
  // Where the rail and caption bottom out. Both share it so the last rail
  // button lines up with the last line of the caption, as on TikTok. Against
  // the safe-area inset rather than a bare number: installed on an iPhone the
  // home indicator takes ~34px, and a fixed offset sat the caption on it.
  // 88px over the nav clears its 60px pill plus its gap. A storefront's bar
  // is taller (glass round buttons either side of the pill) and the rail sat
  // on top of it, so the storefront feed lifts its chrome further.
  // The full-screen viewer (a profile's posts, no nav underneath) used 20px,
  // which sat the rail's last buttons in the bottom corner, under the thumb's
  // resting spot and well below where TikTok/Reels put them; 64 lifts the rail
  // and caption together into the lower third.
  const chromeBottom = `calc(env(safe-area-inset-bottom) + ${storefront ? 150 : overNav ? 88 : 64}px)`;
  const mediaFit = fitContain ? "object-contain" : "object-cover";
  useEffect(() => {
    const el = cardRef.current;
    if (!el || !fitContain || railOutside || !aspect) {
      setSideInset(0);
      return;
    }
    const measure = () => {
      const mediaW = Math.min(el.clientWidth, el.clientHeight * aspect);
      setSideInset(Math.max(0, Math.round((el.clientWidth - mediaW) / 2)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitContain, railOutside, aspect]);
  const coverUrl = coverOverride ?? post.thumbnail_url;
  const firstMedia = post.media[0];
  const coverStill =
    coverUrl ??
    firstMedia?.thumbnail ??
    (firstMedia && firstMedia.type !== "video" ? firstMedia.url : null);
  const backdropUrl =
    coverUrl ??
    firstMedia?.thumbnail ??
    (firstMedia && firstMedia.type !== "video" ? firstMedia.url : null) ??
    (isVideo ? null : post.media_url);

  // "Is this the card being looked at" — two things ride on it. Autoplay is
  // scoped to it (every video in the feed playing at once would saturate the
  // connection on the mobile networks this app is built for, so exactly one
  // plays and the rest sit paused on their poster), and it's what tells the
  // caller which post's linked products to show on its Listed items tab.
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setOnScreen(entry.intersectionRatio >= 0.6), {
      threshold: [0, 0.6, 1],
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Whether this card is on screen or one screen away. Only those cards mount
  // their <video>s (and the blurred backdrop); the rest show the cover still.
  // Every card used to keep a live <video>, and iOS can only decode a handful
  // at once -- past that it hands back garbled, half-drawn frames mid-scroll.
  // One screen of margin means the next post is already loading before the
  // finger gets there.
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      rootMargin: "100% 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (onScreen)
      onActive({
        id: post.id,
        tags,
        authorUsername: post.authorUsername,
        backdrop: backdropUrl,
        aspect,
      });
  }, [onScreen, post.id, tags, onActive, post.authorUsername, backdropUrl, aspect]);

  useEffect(() => {
    const v = videoRef.current;
    const a = audioRef.current;
    const shouldPlay = onScreen && !userPaused;

    if (v) {
      if (shouldPlay) {
        // Rejected play() is normal (a still-loading src, a backgrounded tab) —
        // it must not surface as an unhandled rejection.
        void v.play().catch(() => {});
      } else {
        v.pause();
        // Scrolling back to a post should start it over, the way both references
        // do, rather than resuming from wherever it was abandoned.
        if (!onScreen) v.currentTime = 0;
      }
    }

    if (a) {
      if (shouldPlay) {
        // Unlike the video, this rejection is worth knowing about: it means
        // the browser refused sound for want of a gesture, and the tap
        // handler needs to offer one.
        void a
          .play()
          .then(() => {
            setAudioBlocked(false);
            // Sound is out, so the OS is about to draw a now-playing card
            // whether we like it or not. Claiming it is how it ends up saying
            // what this post is playing instead of the page title — and how
            // the skip buttons stay off it. See media-session.ts.
            claimMediaSession(post.id, {
              title: post.audio_attribution ?? post.audio_name ?? "Original sound",
              artist: post.authorDisplayName,
              artworkUrl: coverUrl ?? post.media_url,
            });
          })
          .catch(() => setAudioBlocked(true));
      } else {
        a.pause();
        releaseMediaSession(post.id);
        // The track belongs to the post, so it restarts with it — coming back
        // to a post should not drop you into the middle of a chorus.
        if (!onScreen) a.currentTime = 0;
      }
    }
    // The post fields are here to satisfy exhaustive-deps honestly rather than
    // to trigger anything: a mounted card's post never changes identity, so
    // they are constants for this effect's whole life. Silencing the rule
    // instead would hide the next dependency that genuinely does change.
  }, [
    onScreen,
    userPaused,
    // The <video> mounts when the card comes near; a fast fling can make it
    // the on-screen card in the same moment, before the element existed.
    near,
    post.id,
    post.audio_attribution,
    post.audio_name,
    post.authorDisplayName,
    coverUrl,
    post.media_url,
  ]);

  // Leaving the feed entirely — closing the overlay, navigating away — has to
  // take the card with it, or the lock screen goes on advertising a post that
  // stopped playing.
  useEffect(() => () => releaseMediaSession(post.id), [post.id]);

  // A deliberate pause belongs to the moment, not to the post: scroll away and
  // back and it plays again.
  useEffect(() => {
    if (!onScreen) setUserPaused(false);
  }, [onScreen]);

  // Single tap toggles playback, double tap likes — so a single tap has to
  // wait out the double-tap window before it commits. 260ms is short enough
  // not to feel laggy and long enough that a real double tap lands inside it.
  const tapTimer = useRef<number | null>(null);
  const tapStart = useRef({ x: 0, y: 0 });
  const singleVideoBuffering = useVideoBuffering(videoRef, onScreen && !userPaused);
  useEffect(
    () => () => {
      if (tapTimer.current) clearTimeout(tapTimer.current);
    },
    [],
  );

  // Counts. There is no likes, comments, saves or shares table yet, so these
  // are the only honest numbers available: what this viewer has done in this
  // session, and how many products are actually linked. Everything else reads
  // 0 rather than showing an invented number.
  const likeCount = liked ? 1 : 0;
  const saveCount = saved ? 1 : 0;

  function handleSave() {
    const next = !saved;
    setSaved(next);
    // The strip only makes sense as confirmation of a save. Un-saving needs no
    // announcement, and re-announcing on every toggle would be noise.
    if (!next) return;
    setToastOpen(true);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastOpen(false), 4500);
  }

  const toastTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  const tapHandlers: TapHandlers = {
    onPointerDown: (e) => {
      tapStart.current = { x: e.clientX, y: e.clientY };
    },
    onPointerUp: (e) => {
      const dx = e.clientX - tapStart.current.x;
      const dy = e.clientY - tapStart.current.y;
      if (Math.hypot(dx, dy) < 10) handleTap();
    },
  };

  function handleTap() {
    if (tapTimer.current !== null) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
      // Double tap only ever likes, never unlikes — same as Instagram. The
      // heart in the rail is the way back out.
      setLiked(true);
      setBurst((n) => n + 1);
      return;
    }
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = null;
      // A tap on a post whose sound autoplay refused is the gesture that
      // refusal was waiting for. It starts the track rather than toggling
      // pause, which would otherwise "pause" something already silent.
      if (audioBlocked && audioRef.current) {
        void audioRef.current
          .play()
          .then(() => setAudioBlocked(false))
          .catch(() => {});
        return;
      }
      // Started HERE, inside the tap, when it should already be playing but
      // isn't: the browser refused autoplay (iOS Low Power Mode), and only a
      // play() from a gesture gets past that -- the effect's play() never
      // would. Otherwise the tap toggles pause on what's on screen now.
      const visibleVideo = isCarousel ? carouselVideoRef.current : videoRef.current;
      if (visibleVideo && visibleVideo.paused && !userPaused) {
        void visibleVideo.play().catch(() => {});
        return;
      }
      if (currentIsVideo || hasAudio) setUserPaused((p) => !p);
    }, 260);
  }

  async function toggleFollow() {
    // Signed out: the + is still shown (it is how people learn they can
    // follow), and tapping it is the way in.
    if (!viewerId) {
      void navigate({ to: "/sign-in" });
      return;
    }
    if (followPending) return;
    const next = !following;
    setFollowing(next);
    setFollowPending(true);
    try {
      const { error } = next
        ? await supabase
            .from("follows")
            .insert({ follower_id: viewerId, following_id: post.user_id })
        : await supabase
            .from("follows")
            .delete()
            .eq("follower_id", viewerId)
            .eq("following_id", post.user_id);
      if (error) throw error;
    } catch (err) {
      console.error("PostFeed: follow toggle failed", err);
      setFollowing(!next);
    } finally {
      setFollowPending(false);
    }
  }

  return (
    <div
      ref={cardRef}
      data-post-id={post.id}
      className={`relative w-full h-full text-white ${railOutside ? "" : "bg-black"}`}
      // "always": one post per swipe, however hard the flick -- without it a
      // fling skipped several posts and started (and dropped) a video for each.
      style={{ scrollSnapAlign: "start", scrollSnapStop: "always" }}
    >
      <MediaBox outside={railOutside}>
        {/* A post that isn't the screen's shape sits whole on plain black,
          like TikTok -- no blurred copy of it around the edges (Diadem,
          2026-12-06: the "frosted glass" read as something still loading). */}
        {!near && (isCarousel || isVideo) ? (
          // Off screen: the cover still, no decoder. See `near` above.
          coverStill ? (
            <img
              src={coverStill}
              alt=""
              loading="lazy"
              className={`absolute inset-0 w-full h-full ${mediaFit}`}
            />
          ) : null
        ) : isCarousel ? (
          <PostCarousel
            media={
              coverOverride
                ? post.media.map((item, index) =>
                    index === 0 ? { ...item, thumbnail: coverOverride } : item,
                  )
                : post.media
            }
            fit={mediaFit}
            playing={onScreen && !userPaused}
            tap={tapHandlers}
            onIndexChange={setSlide}
            activeVideoRef={carouselVideoRef}
            onSwipePastEnd={onSwipePastEnd}
          />
        ) : isVideo ? (
          <>
            <video
              ref={videoRef}
              src={post.media_url}
              poster={coverUrl ?? undefined}
              loop
              muted
              playsInline
              disablePictureInPicture
              disableRemotePlayback
              preload="metadata"
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight);
              }}
              className={`absolute inset-0 w-full h-full ${mediaFit}`}
            />
            {singleVideoBuffering && <BufferingSpinner />}
          </>
        ) : (
          <LoadingImg
            src={post.media_url}
            alt=""
            onLoad={(e) => {
              const i = e.currentTarget;
              if (i.naturalWidth && i.naturalHeight) setAspect(i.naturalWidth / i.naturalHeight);
            }}
            className={`absolute inset-0 w-full h-full ${mediaFit}`}
          />
        )}

        {/* Scrims so the rail and caption stay readable over a bright post —
          and, on a contained post, so the media's edge fades into the
          backdrop instead of ending on a hard line under the caption. */}
        {fitContain && (
          <>
            <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/45 to-transparent" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[45%] bg-gradient-to-t from-black/70 via-black/25 to-transparent" />
          </>
        )}
      </MediaBox>

      {/* The post's sound. Looped, because a track is almost always longer or
          shorter than the pictures it plays over and neither end should be a
          silence. No `controls` — the tap surface above already owns
          play/pause for this card. */}
      {post.audio_url && <audio ref={audioRef} src={post.audio_url} loop preload="none" />}

      {/* The tap surface. Its own layer rather than a handler on the media so
          it can sit under the rail and the caption — those get their own taps
          — and so a photo post is tappable for the double-tap like too. The
          movement guard keeps a scroll that ends with a lift from registering
          as a tap. */}
      {/* A carousel takes these handlers itself (see PostCarousel): a layer
          over it would swallow every swipe. */}
      {!isCarousel && <div className="absolute inset-0" {...tapHandlers} />}
      {isCarousel && (
        <CarouselCount
          index={slide}
          total={post.media.length}
          top={`calc(env(safe-area-inset-top) + ${isProfileViewer ? 14 : 64}px)`}
        />
      )}

      {/* Pause glyph, only for a deliberate pause. It used to show whenever
          the video wasn't playing, which — now that playback starts on its
          own — would mean a play button flashing over every card you scroll
          past. */}
      {(currentIsVideo || hasAudio) && userPaused && (
        <motion.div
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
          initial={{ opacity: 0, scale: 1.25 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.12 }}
        >
          <Play size={64} className="text-white/75" fill="currentColor" strokeWidth={0} />
        </motion.div>
      )}

      {/* Double-tap like burst. Keyed on a counter so tapping again while the
          previous heart is still fading restarts it instead of doing nothing. */}
      <AnimatePresence>
        {burst > 0 && (
          <motion.div
            key={burst}
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
            initial={{ opacity: 0, scale: 0.4 }}
            animate={{ opacity: [0, 1, 1, 0], scale: [0.4, 1.15, 1, 1.4] }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.85, times: [0, 0.2, 0.6, 1] }}
          >
            <Heart size={112} className="text-white" fill="#fe2c55" strokeWidth={0} />
          </motion.div>
        )}
      </AnimatePresence>

      <div
        className="absolute flex flex-col items-center text-white"
        style={{ bottom: chromeBottom, right: 6 + sideInset }}
      >
        {/* Avatar always sits above the action rail, in line with it — only
            the follow +/check badge is conditional on not being your own post.
            Sized well above the 26px icons below it: at 36px it read as just
            another item in the rail rather than the head of it. */}
        {/* On a storefront the picture is the store's and there's no follow:
            the feed is the store's, not a person's. */}
        {(() => {
          const picture = SOCIAL ? post.authorAvatar : storePicture;
          return (
            <div className="relative mb-5">
              <div className="w-12 h-12 rounded-full overflow-hidden bg-white/20 border-2 border-white shadow-[0_1px_4px_rgba(0,0,0,0.35)]">
                {picture && <img src={picture} alt="" className="w-full h-full object-cover" />}
              </div>
              {SOCIAL && !isOwnPost && (
                <button
                  type="button"
                  onClick={toggleFollow}
                  aria-label={following ? "Unfollow" : "Follow"}
                  // A 21px dot is too small to hit reliably; the ::before pads
                  // the touch target out to 40px without changing what's drawn.
                  className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 flex items-center justify-center w-[22px] h-[22px] rounded-full bg-[#fe2c55] text-white active:scale-90 before:absolute before:-inset-[9px] before:content-['']"
                >
                  {following ? (
                    <Check size={13} strokeWidth={3} />
                  ) : (
                    <Plus size={13} strokeWidth={3} />
                  )}
                </button>
              )}
            </div>
          );
        })()}
        <div className="flex flex-col items-center gap-2.5">
          {/* A storefront's feed is for shopping: no likes, comments or
              wishlist, just the pieces and the way to the seller. */}
          {SOCIAL && (
            <>
              <RailAction
                label={liked ? "Unlike" : "Like"}
                caption="Likes"
                pressed={liked}
                onPress={() => setLiked((v) => !v)}
              >
                {/* Keyed on `liked` so the icon remounts and replays its pop on
                every change — the state itself is already synchronous. */}
                <motion.span
                  key={liked ? "on" : "off"}
                  initial={{ scale: liked ? 0.6 : 1 }}
                  animate={{ scale: 1 }}
                  transition={{ type: "spring", stiffness: 800, damping: 18 }}
                  className="block"
                >
                  <Heart
                    size={28}
                    className={liked ? "text-[#fe2c55]" : "text-white"}
                    fill={liked ? "#fe2c55" : "none"}
                  />
                </motion.span>
              </RailAction>

              <RailAction label="Comments" caption="Comments" onPress={() => setCommentsOpen(true)}>
                <MessageCircle size={28} />
              </RailAction>

              <RailAction
                label={saved ? "Remove from favourites" : "Add to favourites"}
                caption="Wishlist"
                pressed={saved}
                onPress={handleSave}
              >
                <motion.span
                  key={saved ? "on" : "off"}
                  initial={{ scale: saved ? 0.6 : 1 }}
                  animate={{ scale: 1 }}
                  transition={{ type: "spring", stiffness: 800, damping: 18 }}
                  className="block"
                >
                  <Bookmark
                    size={28}
                    className={saved ? "text-[#f5c518]" : "text-white"}
                    fill={saved ? "#f5c518" : "none"}
                  />
                </motion.span>
              </RailAction>
            </>
          )}

          {/* Add-to-cart: adds every product tagged on this post at once so
              the viewer can keep scrolling without leaving the feed.
              Hidden by WHO'S BROWSING, not by who owns the post: a store
              identity doesn't buy, so it never sees the cart. Browsing as
              yourself you always see it — including on your own posts and
              your own store's, because owning a shop doesn't stop you buying
              from it. The cart is local to the device (lib/cart.ts), so this
              works signed out too. */}
          {!asStore && (
            <RailAction label="Add tagged items to cart" onPress={() => void addTaggedToBag()}>
              <BagPlus size={28} />
            </RailAction>
          )}

          {/* Link products — owner-only, directly above the "more" dots.
              Linking is what makes a post shoppable: the products picked here
              are what draw the chips under the caption and what a stranger
              swiping to Listed items on this post ends up looking at. */}
          {isOwnerView && (
            <RailAction label="Link products" caption="Link" onPress={() => setLinkOpen(true)}>
              <Link2 size={28} />
            </RailAction>
          )}

          {/* "More" replaces the share plane only in your own profile's post
              viewer -- that's the management surface. It opens the same sheet
              with the owner's actions under the share rows: edit caption, link
              products, delete. In the home feed the same post of yours is just
              another post in the stream, so it keeps the plane. */}
          {isOwnerView ? (
            <RailAction label="More" onPress={() => setShare("open")}>
              <MoreHorizontal size={28} />
            </RailAction>
          ) : (
            <RailAction label="Share" onPress={() => setShare("open")}>
              <Forward size={28} />
            </RailAction>
          )}
        </div>
      </div>

      <div
        className="absolute"
        style={{
          bottom: chromeBottom,
          left: 16 + sideInset,
          right: (railOutside ? RAIL_OUTSIDE_W + 16 : 72) + sideInset,
        }}
      >
        {isCarousel && <CarouselDots index={slide} total={post.media.length} />}
        {SOCIAL && (
          <p className="text-[14px] font-semibold truncate text-white">
            {post.authorDisplayName ?? "User"}
          </p>
        )}
        {caption && <p className="text-[13px] text-white/80 mt-0.5">{caption}</p>}
        {post.location && (
          <p className="text-[12px] text-white/50 flex items-center gap-1 mt-1">
            <MapPin size={12} /> {post.location}
          </p>
        )}
        {/* What you're hearing — and, while autoplay is still refusing, how to
            start it. The prompt is part of this line rather than a badge
            elsewhere so there is exactly one place on the card that talks
            about sound. */}
        {/* A catalogue track under a licence that requires it shows its full
            credit here rather than just its title. That line is a condition of
            being allowed to play the track at all, so unlike the title it is
            allowed to wrap, and is not clamped either. Commons' artist field
            sometimes holds the whole required credit rather than a name — one
            real track carries 'Required credit: "music by audionautix.com"' as
            its artist — and a clamp would be the app deciding which half of a
            licence condition to honour.
            
            The autoplay prompt is appended to it rather than replacing it.
            `audioBlocked` is the *default* state on iOS and Android until the
            viewer makes a gesture, so a prompt that took the line over would
            hide the credit on almost every mobile view of the post — which is
            every view that matters. */}
        {showsSoundLine && (
          <p className="text-[12px] text-white/60 flex items-start gap-1 mt-1">
            <Music size={12} className="shrink-0 mt-[3px]" />
            <span className={post.audio_attribution ? "" : "truncate"}>
              {post.audio_attribution ?? post.audio_name ?? "Original sound"}
              {hasAudio && audioBlocked && " · Tap for sound"}
            </span>
          </p>
        )}
        {/* Linked products live in Listed items, never on the video. */}
        {SOCIAL && tags.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pt-2.5" style={{ scrollbarWidth: "none" }}>
            {tags.map((t) => (
              <div
                key={t.id}
                className="shrink-0 flex items-center gap-2 rounded-full pl-1 pr-3 py-1"
                style={{ background: "rgba(255,255,255,0.1)" }}
              >
                <img
                  src={t.image ?? BLANK_IMAGE}
                  alt=""
                  className="w-6 h-6 rounded-full object-cover"
                />
                <span className="text-[12px]">
                  {t.title}
                  {t.price != null ? ` · ₦${t.price.toLocaleString()}` : ""}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <SaveToast
        open={toastOpen}
        hasItems={tags.length > 0}
        onDismiss={() => setToastOpen(false)}
      />

      <CommentSheet open={commentsOpen} onClose={() => setCommentsOpen(false)} />
      {/* Copy link + save for offline. Every carousel item goes to the
          offline cache, not just what's on screen. */}
      {share !== "never" && (
        <Suspense fallback={null}>
          <PostShareSheet
            open={share === "open"}
            onClose={() => setShare("closed")}
            storeId={post.store_id}
            post={{
              postId: post.id,
              caption,
              author: { displayName: post.authorDisplayName, username: post.authorUsername },
              media: post.media,
              posterUrl: backdropUrl,
              audioUrl: post.audio_url,
              audioLabel: post.audio_attribution ?? post.audio_name,
            }}
            manage={
              isOwnerView
                ? {
                    caption,
                    saveCaption: async (next) => {
                      const res = await authedFetch("/api/posts", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ id: post.id, caption: next }),
                      });
                      const body = (await res.json().catch(() => ({}))) as { error?: string };
                      if (!res.ok) throw new Error(body.error ?? "Couldn't save the caption");
                      setCaption(next || null);
                    },
                    editCover: isVideo ? () => setCoverOpen(true) : undefined,
                    linkProducts: () => setLinkOpen(true),
                    deletePost: async () => {
                      const { data, error } = await supabase
                        .from("posts")
                        .delete()
                        .eq("id", post.id)
                        .select("id");
                      if (error || !data?.length) throw new Error("Couldn't delete the post");
                      onDeleted?.();
                    },
                  }
                : undefined
            }
          />
        </Suspense>
      )}
      {isOwnerView && isVideo && coverOpen && (
        <Suspense fallback={null}>
          <CoverPickerSheet
            url={post.media_url}
            onClose={() => setCoverOpen(false)}
            onPick={async (blob) => {
              const { uploadPostPhoto } = await import("@/lib/post-media-upload");
              const { url } = await uploadPostPhoto(blob, "thumbnail");
              const res = await authedFetch("/api/posts", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: post.id, thumbnailUrl: url }),
              });
              if (!res.ok) {
                const body = (await res.json().catch(() => ({}))) as { error?: string };
                throw new Error(body.error ?? "Couldn’t save the cover");
              }
              setCoverOverride(url);
              void queryClient.invalidateQueries({ queryKey: ["profile-posts", post.user_id] });
              void queryClient.invalidateQueries({ queryKey: ["home-explore-posts"] });
              setCoverOpen(false);
            }}
          />
        </Suspense>
      )}
      {bagToast}
      {lockedBanner}
      {isOwnerView && (
        <LinkProductsSheet
          open={linkOpen}
          onClose={() => setLinkOpen(false)}
          postId={post.id}
          linked={tags}
          onChange={setTags}
        />
      )}
    </div>
  );
}

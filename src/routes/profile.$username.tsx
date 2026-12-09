import { PaperPlaneTilt, UserCheck, UserPlus } from "@/components/icons/phosphor";
import { PROFILE_SEARCH_ENABLED } from "@/lib/features";
import { createFileRoute, useNavigate, useParams, useRouter } from "@tanstack/react-router";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchStoreLogoUrl } from "@/lib/store-logo";
import {
  useCallback,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  type ReactElement,
} from "react";
import {
  motion,
  AnimatePresence,
  useDragControls,
  useMotionValue,
  useTransform,
  animate,
} from "framer-motion";
import type { MotionValue } from "framer-motion";
import {
  ArrowLeft,
  ArrowLeftRight,
  Share2,
  Search,
  Menu,
  Star,
  X,
  Bell,
  BellRing,
  UserRound,
} from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { useGoRoot } from "@/hooks/use-back";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { useSession } from "@/hooks/use-session";
import { useOwnStores } from "@/hooks/use-own-store";
import { useOwnAccountType } from "@/hooks/use-own-account-type";
import { hasInstalledApp } from "@/lib/installed-app";
import { isStandalone } from "@/lib/standalone";
import { isInstallablePhone } from "@/lib/platform";
import { useStoreSetupStatus } from "@/hooks/use-store-setup-status";
import { useStoreCatalogReadiness, isStorefrontVisible } from "@/hooks/use-store-catalog-readiness";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { BottomNav } from "@/components/BottomNav";
import { SellerWelcomeTour } from "@/components/store/SellerWelcomeTour";
import { sellerWelcomeSeen } from "@/components/store/seller-welcome";
import { ProfileTabEmptyState } from "@/components/ProfileTabEmptyState";
import { PostsGrid } from "@/components/profile/PostsGrid";
import { PublicStorefront } from "@/components/store-themes/full-previews";
import { Stat, MenuRow } from "@/components/profile/profile-chrome";
import { PERSONAL_TABS, type TabKey } from "@/components/profile/profile-tabs";
import { TabPager } from "@/components/profile/TabPager";
import { ProfileTabStrip } from "@/components/profile/ProfileTabStrip";
import { ShareProfileOverlay } from "@/components/profile/ShareProfileOverlay";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  profileQueryOptions,
  profileStatsQueryOptions,
  profileStoresQueryOptions,
  followStatusQueryOptions,
} from "@/lib/queries/profile";

export const Route = createFileRoute("/profile/$username")({
  // ?tab=store opens straight onto the storefront (the theme picker's
  // "Next: see your storefront" lands here).
  // welcome: arriving from the setup checklist's "see your storefront" --
  // runs the seller welcome tour once (SellerWelcomeTour).
  validateSearch: (search: Record<string, unknown>): { tab?: "store"; welcome?: true } => ({
    ...(search.tab === "store" ? { tab: "store" as const } : {}),
    ...(search.welcome === true || search.welcome === "true" ? { welcome: true as const } : {}),
  }),
  // Fire-and-forget: starts this fetch as early as `intent` preload allows
  // (hover/touch-start on a Link to this route — see router.tsx) without
  // making navigation wait on it. The component below still reads the same
  // query via useQuery in its ordinary non-suspending loading/data pattern,
  // so a cold visit (no preload — e.g. a direct URL) behaves exactly as
  // before; a preloaded one just finds the data already there.
  loader: ({ context, params }) => {
    void context.queryClient.ensureQueryData(profileQueryOptions(params.username));
  },
  head: () => ({ meta: [{ title: "Profile — Oakmonte" }] }),
  component: ProfilePage,
});

type ProfileRow = {
  id: string;
  personal_username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  following_count: number;
  followers_count: number;
  rating: number;
  rating_count: number;
  sold_items_count: number;
};

// Remembers, per account on this device, that the store checklist was once seen
// finished. The prompt no longer waits for the checklist's network calls to
// resolve before opening (that wait is what made it feel late), so this is
// what keeps it from flashing at a seller who is already done.
const STORE_SETUP_DONE_KEY = "oak-store-setup-done";

function knownSetupDone(userId: string) {
  try {
    return localStorage.getItem(`${STORE_SETUP_DONE_KEY}:${userId}`) === "1";
  } catch {
    return false;
  }
}

const APP_PROMPT_SEEN_KEY = "oak-profile-app-prompt-seen";

// Once per browser session, so "Not now" means not now rather than never --
// and never a nag on every visit to the profile within one sitting.
function hasSeenAppPrompt(userId: string) {
  try {
    return sessionStorage.getItem(`${APP_PROMPT_SEEN_KEY}:${userId}`) === "1";
  } catch {
    return false;
  }
}

function markAppPromptSeen(userId: string) {
  try {
    sessionStorage.setItem(`${APP_PROMPT_SEEN_KEY}:${userId}`, "1");
  } catch {
    return;
  }
}

function rememberSetupDone(userId: string) {
  try {
    localStorage.setItem(`${STORE_SETUP_DONE_KEY}:${userId}`, "1");
  } catch {
    return;
  }
}

// Sellers-only: personal profiles aren't shown any more -- the store profile
// is the profile. Any /profile/<username> (an old link, a stray button, the
// back stack) goes to that person's store profile instead. Usernames and
// display names are still collected; ProfileView stays for master-piece.
function ProfilePage() {
  const { username } = useParams({ from: "/profile/$username" });
  const navigate = useNavigate();
  const { user, loading } = useSession();
  const [noStore, setNoStore] = useState<"own" | "other" | null>(null);

  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    void (async () => {
      const { data: person } = await supabase
        .from("public_profiles")
        .select("id")
        .eq("personal_username", username)
        .maybeSingle();
      const { data: store } = person?.id
        ? await supabase
            .from("stores")
            .select("store_username")
            .eq("owner_id", person.id)
            .order("created_at", { ascending: true })
            .limit(1)
            .maybeSingle()
        : { data: null };
      if (cancelled) return;
      if (store) {
        void navigate({
          to: "/store-profile/$storeUsername",
          params: { storeUsername: store.store_username },
          replace: true,
        });
      } else if (person?.id && person.id === user?.id) {
        void navigate({ to: "/store", replace: true });
      } else {
        setNoStore(person?.id === user?.id ? "own" : "other");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [username, loading, user?.id, navigate]);

  if (noStore === "other") {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-black px-10 text-center text-white">
        <p className="text-[20px] font-bold">This profile isn&apos;t available</p>
        <p className="mt-2 text-[14.5px] text-white/55">Only stores have profiles on Oakmonte.</p>
      </div>
    );
  }
  return <div className="min-h-dvh bg-black" />;
}

/** The whole profile page for `username`. The route renders it from the URL;
 *  Explore's Profile tab renders it `embedded` for the author of the post you
 *  just swiped past, so it is literally the same page, without a second
 *  bottom nav (Explore has its own). */
export function ProfileView({
  username,
  initialTab,
  welcome,
  embedded = false,
}: {
  username: string;
  initialTab?: "store";
  welcome?: true;
  embedded?: boolean;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const goRoot = useGoRoot();
  const { user, loading: sessionLoading } = useSession();
  const { stores: ownedStores, loading: ownedStoresLoading } = useOwnStores();
  const queryClient = useQueryClient();
  const { data: baseProfile, isPending: profileLoading } = useQuery(profileQueryOptions(username));
  // Every read this page does is cached. They used to be raw useEffect
  // fetches with no cache at all, which is what made the page visibly
  // reassemble itself — name "…", counts 0, empty grid — on every single
  // open, even when you'd been here seconds earlier.
  const { data: stats } = useQuery(profileStatsQueryOptions(baseProfile?.id));
  const profile: ProfileRow | null = baseProfile
    ? {
        ...baseProfile,
        following_count: stats?.following_count ?? 0,
        followers_count: stats?.followers_count ?? 0,
        rating: stats?.rating ?? 0,
        rating_count: stats?.rating_count ?? 0,
        sold_items_count: stats?.sold_items_count ?? 0,
      }
    : null;
  const [activeTab, setActiveTab] = useState<TabKey>(initialTab ?? "posts");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  // Drawers and sheets each take a history entry, so one back press closes
  // the thing on top rather than leaving the profile.
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useOverlayHistory(menuOpen, closeMenu);
  const { data: stores = [] } = useQuery(profileStoresQueryOptions(baseProfile?.id));
  const [storePickerOpen, setStorePickerOpen] = useState(false);
  const closeStorePicker = useCallback(() => setStorePickerOpen(false), []);
  useOverlayHistory(storePickerOpen, closeStorePicker);
  const [shareOpen, setShareOpen] = useState(false);
  // Oldest-first, same tie-break as useOwnStores — "the" store for anything
  // on this page that isn't multi-store aware yet (the Store tab preview).
  const store = stores[0] ?? null;
  // Stars and Sold Items are seller stats: only store owners have them, and an
  // owner can hide them from Settings > Store (profiles.hide_store_stats). The
  // flag is per owner, not per store, and applies to the owner's own view too.
  const showSellerStats = stores.length > 0 && !baseProfile?.hide_store_stats;
  // The store's picture, shown on the switch-to-store button in the top bar.
  const { data: storeLogoUrl = null } = useQuery({
    queryKey: ["store-logo", store?.id],
    queryFn: () => fetchStoreLogoUrl(store!.id),
    enabled: !!store?.id,
    staleTime: 60_000,
  });
  // theme_id stays null until the seller explicitly saves a theme (see
  // useStoreTheme.ts) — a store row exists as soon as onboarding names it,
  // well before there's anything real to preview, so this is the signal for
  // "actually set up" rather than just "a stores row exists".
  const storeIsSetUp = !!store?.theme_id;
  const isOwnProfile = !!user && !!profile && user.id === profile.id;
  // Full four-step checklist (payout, pickup location, a product listed, a
  // theme picked) — the same "done" store.index.tsx's own cards use, and a
  // stricter bar than storeIsSetUp above (which only checks the theme, for
  // the narrower "is there enough to preview a storefront" question). This
  // one gates the seller prompt below: a store row existing, or even having
  // a theme, isn't "already set up my store" the way a seller means it.
  //
  // Null for anyone else's profile, which is most views of this page. `store`
  // above belongs to the profile being *viewed*, so passing it unconditionally
  // fired four round trips — three Supabase counts plus an authed payout
  // fetch — against a stranger's store on every visit, and RLS is off on
  // `stores`/`products`, so they succeeded rather than coming back empty.
  // Every value it returns is read behind `isOwnProfile` anyway.
  const storeSetupStatus = useStoreSetupStatus(isOwnProfile ? (store?.id ?? null) : null);
  // The reverse scope of storeSetupStatus above: only fetched for a NON-owner
  // viewer, because the owner must always be able to see and edit their own
  // in-progress storefront regardless of catalog state -- only a stranger is
  // gated on whether there's actually anything real to show them (see
  // storefrontVisible below, and useStoreCatalogReadiness's own comment for
  // why CollectionsGrid's demo-product fallback makes this necessary).
  //
  // Gated on the session having actually resolved (same condition
  // `ownershipKnown` below uses), not just `!isOwnProfile` -- before the
  // session loads, `isOwnProfile` reads false for EVERYONE, including the
  // store's own owner, which used to fire this against the owner's own store
  // on every visit and throw the result away the instant `user` resolved.
  const catalogReadiness = useStoreCatalogReadiness(
    !sessionLoading && !!profile && !isOwnProfile ? (store?.id ?? null) : null,
  );
  const searchInputRef = useRef<HTMLInputElement>(null);
  // Where the Store sheet's top edge should sit — near the TOP of the avatar
  // circle, so the sheet covers most of the avatar plus the name/rating/
  // stats/bio below it, with only a sliver of the avatar and the header bar
  // left showing (dimmed by the backdrop). Tracked continuously (not just on the tap that opens it) in
  // case layout shifts, e.g. once the avatar image finishes loading.
  const avatarRef = useRef<HTMLDivElement>(null);
  const [sheetTop, setSheetTop] = useState(0);
  // Which tab was active right before Store was opened — tapping outside the
  // sheet, or dragging it down, restores this instead of always landing on
  // Posts.
  const previousTabRef = useRef<TabKey>("posts");
  // Drag-to-dismiss is started by hand from the sheet's grab strip rather
  // than by a dragListener on the sheet itself: the sheet's body is a
  // scrolling storefront whose product tiles are horizontal carousels, and a
  // listener spanning all of it would swallow both of those gestures. The
  // body gets its own narrower pull-down instead (see the effect below).
  const storeSheetDrag = useDragControls();
  // The sheet's vertical offset, shared by the grab strip's framer drag and
  // the body's hand-rolled pull-down so both move the same sheet.
  const storeSheetY = useMotionValue(0);
  const storeScrollRef = useRef<HTMLDivElement>(null);
  const { data: isFollowing = false, isPending: followPending } = useQuery(
    followStatusQueryOptions(user?.id, baseProfile?.id),
  );
  const [followBusy, setFollowBusy] = useState(false);
  // Whether the bell shows as "on" — the follows table has no notify column
  // yet, so this is visual/session-only, not persisted.
  const [notifyEnabled, setNotifyEnabled] = useState(false);
  const [sellerPromptOpen, setSellerPromptOpen] = useState(false);
  const [appPromptOpen, setAppPromptOpen] = useState(false);
  const accountType = useOwnAccountType();
  // Briefly lights the hamburger menu's "Oakmonte Store" row during the
  // guided walkthrough below, as if it had just been tapped.
  const [storeRowLit, setStoreRowLit] = useState(false);
  // Cleared on unmount (navigating away mid-tour) so a stale timeout can't
  // fire setState after this page is gone.
  const tourTimeouts = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => tourTimeouts.current.forEach(clearTimeout), []);

  // Until the session resolves we don't know whose profile this is, and
  // guessing "not yours" meant your own profile briefly rendered a Follow
  // button and a Message button, with no menu and no bottom nav, before
  // swapping — the exact "page reassembling itself" this pass is fixing.
  // Owner-only chrome waits; visitor-only chrome waits too.
  const ownershipKnown = !sessionLoading && !!profile;

  // Opens as soon as we know this is a seller's own profile -- it deliberately
  // does NOT wait for the checklist's four network calls to finish, which is
  // what made it appear late. If they turn out to be finished (or the status
  // can't be loaded, so we can't tell), it closes again; a seller known from
  // an earlier visit to be finished never sees it open at all.
  const leavingForStore = useRef(false);
  useEffect(() => {
    if (!ownershipKnown || !isOwnProfile || !user || leavingForStore.current) return;
    if (storeSetupStatus.complete) {
      rememberSetupDone(user.id);
      setSellerPromptOpen(false);
      return;
    }
    if (storeSetupStatus.failed) {
      setSellerPromptOpen(false);
      return;
    }
    if (ownedStoresLoading || ownedStores.length === 0 || knownSetupDone(user.id)) return;
    setSellerPromptOpen(true);
  }, [
    isOwnProfile,
    ownedStores,
    ownedStoresLoading,
    ownershipKnown,
    storeSetupStatus.complete,
    storeSetupStatus.failed,
    user,
  ]);

  // Creators and curators get the "put it on your home screen" offer. Sellers
  // are excluded -- they have the store prompt above and their own install step
  // in the setup checklist -- and so is anyone already in the installed app,
  // anyone whose account has opened it before, and any device that can't install
  // (a laptop).
  useEffect(() => {
    if (!ownershipKnown || !isOwnProfile || !user) return;
    if (accountType !== "creator" && accountType !== "curator") return;
    if (ownedStoresLoading || ownedStores.length > 0) return;
    if (isStandalone() || !isInstallablePhone() || hasInstalledApp(user)) return;
    if (hasSeenAppPrompt(user.id)) return;
    markAppPromptSeen(user.id);
    setAppPromptOpen(true);
  }, [accountType, isOwnProfile, ownedStores, ownedStoresLoading, ownershipKnown, user]);

  // Shared with TabPager so the tab strip animates off the same value the
  // content does, frame for frame.
  const pagerX = useMotionValue(0);
  const [pageWidth, setPageWidth] = useState(0);

  // findIndex can't miss (activeTab is always a TabKey), but a -1 would send
  // the pager to +pageWidth and strand it off-screen, so it's clamped.
  // An owner who sells from the store profile only (stores.store_profile_only)
  // gets no Store tab here, which leaves their personal profile free of store
  // content. The switch button still reaches the store profile.
  // No Store tab at all since the sellers-only pivot (see PERSONAL_TABS).
  const profileTabs = PERSONAL_TABS;
  const tabIndex = Math.max(
    0,
    profileTabs.findIndex((t) => t.key === activeTab),
  );

  const goToTab = (nextIndex: number) => {
    if (nextIndex >= 0 && nextIndex < profileTabs.length) {
      setActiveTab(profileTabs[nextIndex].key);
    }
  };

  // Home and the seller dashboard are the two places people jump to next
  // from a profile most often (the bottom pill, and "Manage store" from the
  // Store sheet) — warming their route chunk here means that tap doesn't
  // pay for it. defaultPreload is "intent" (hover/touch-start), which never
  // fires on a page you're already sitting on, so this is deliberately
  // manual rather than relying on the router's own preload config.
  useEffect(() => {
    router.preloadRoute({ to: "/home" }).catch(() => {});
    router.preloadRoute({ to: "/store" }).catch(() => {});
  }, [router]);

  async function toggleFollow() {
    if (!profile || followBusy) return;
    if (!user) {
      navigate({ to: "/sign-in" });
      return;
    }
    const wasFollowing = isFollowing;
    const followKey = followStatusQueryOptions(user.id, profile.id).queryKey;
    const statsKey = profileStatsQueryOptions(profile.id).queryKey;
    const shiftFollowers = (by: number) =>
      queryClient.setQueryData(statsKey, (old) =>
        old ? { ...old, followers_count: Math.max(0, old.followers_count + by) } : old,
      );

    setFollowBusy(true);
    // Optimistic, straight into the cache so the button and the follower
    // count flip on the tap rather than on the round-trip.
    queryClient.setQueryData(followKey, !wasFollowing);
    shiftFollowers(wasFollowing ? -1 : 1);

    const { error } = wasFollowing
      ? await supabase
          .from("follows")
          .delete()
          .eq("follower_id", user.id)
          .eq("following_id", profile.id)
      : await supabase.from("follows").insert({ follower_id: user.id, following_id: profile.id });
    if (error) {
      console.error("ProfilePage: failed to toggle follow", error);
      queryClient.setQueryData(followKey, wasFollowing);
      shiftFollowers(wasFollowing ? 1 : -1);
    } else if (wasFollowing) {
      setNotifyEnabled(false);
    }
    setFollowBusy(false);
  }

  useEffect(() => {
    if (searchOpen) {
      const t = setTimeout(() => searchInputRef.current?.focus(), 200);
      return () => clearTimeout(t);
    }
  }, [searchOpen]);

  useEffect(() => {
    const el = avatarRef.current;
    if (!el) return;
    // Embedded in Explore the page scrolls inside its own container, not the
    // window, so a profile scrolled down puts the avatar above the screen and
    // the sheet would cover everything. Bring it back to the top as Store
    // opens, the way the standalone page looks when you tap Store.
    if (embedded && activeTab === "store") {
      el.closest<HTMLElement>("[data-embedded-profile]")?.scrollTo({ top: 0 });
    }
    const update = () => {
      const rect = el.getBoundingClientRect();
      // A fifth of the way down the avatar, not its middle: the sheet sat a
      // little low, and the storefront deserves the extra ~30px. Still low
      // enough that the top of the avatar shows above it.
      setSheetTop(rect.top + rect.height * 0.2);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
    // Re-measured when the tab changes (i.e. when Store opens) rather than on
    // every scroll event. This used to listen to window scroll and setState on
    // each one, which re-rendered the WHOLE profile — pager, grids and all — on
    // every frame of a scroll, and was the main reason scrolling here felt
    // heavy. The value only matters at the moment the sheet rises, and the
    // page is scroll-locked while it's up, so it can't drift underneath.
  }, [profile?.id, activeTab, embedded]);

  // --- TikTok-style scroll ----------------------------------------------------
  // The header (avatar, name, stats, bio) scrolls away; the top bar and the tab
  // strip stay pinned, and the top bar picks up the name once the big one has
  // gone. Each tab remembers how far down it was: switching tabs while the
  // strip is pinned lands the new tab where you left it (or at its top), with
  // the strip still pinned — instead of the page jumping by however much
  // taller or shorter the new tab's content is.
  const topBarRef = useRef<HTMLDivElement>(null);
  const [topBarH, setTopBarH] = useState(48);
  useLayoutEffect(() => {
    const el = topBarRef.current;
    if (!el) return;
    const measure = () => setTopBarH(el.getBoundingClientRect().height);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const nameRef = useRef<HTMLDivElement>(null);
  const [nameScrolledAway, setNameScrolledAway] = useState(false);
  useEffect(() => {
    const el = nameRef.current;
    if (!el) return;
    // An observer, not a scroll listener: it fires on the crossing only.
    const io = new IntersectionObserver(
      ([entry]) => {
        setNameScrolledAway(!entry.isIntersecting && entry.boundingClientRect.top < topBarH);
      },
      { rootMargin: `-${Math.round(topBarH)}px 0px 0px 0px` },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [topBarH, profile?.id]);

  const stripAnchorRef = useRef<HTMLDivElement>(null);
  const tabScroll = useRef<Partial<Record<TabKey, number>>>({});
  const lastTabRef = useRef(activeTab);
  useLayoutEffect(() => {
    const prev = lastTabRef.current;
    lastTabRef.current = activeTab;
    // Store is a sheet over the page, not a page in the scroll — and the body
    // is scroll-locked while it's up.
    if (prev === activeTab || prev === "store" || activeTab === "store") return;
    const anchor = stripAnchorRef.current;
    if (!anchor) return;
    const stickAt = anchor.getBoundingClientRect().top + window.scrollY - topBarH;
    const y = window.scrollY;
    tabScroll.current[prev] = y;
    // Header still (partly) showing: leave the page where it is, like TikTok.
    if (y < stickAt - 1) return;
    const target = Math.max(stickAt, tabScroll.current[activeTab] ?? stickAt);
    // Two frames: TabPager sizes itself to the incoming page in an effect, and
    // a scroll written before that lands is clamped to the OLD page's height.
    // "instant" because html has scroll-behavior: smooth, and a restore that
    // glides reads as the page moving by itself.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => window.scrollTo({ top: target, behavior: "instant" })),
    );
  }, [activeTab, topBarH]);

  // A visitor should never land on a storefront with nothing real behind it —
  // CollectionsGrid fills an empty catalog with fake demo products and
  // collections indistinguishable from real ones, which is fine for the
  // owner previewing their own in-progress store, not fine as what a
  // stranger sees. The owner is exempt (see catalogReadiness above); a
  // non-owner whose store fails this falls through to the existing
  // ProfileTabEmptyState below, same as any other empty tab. See
  // isStorefrontVisible for why `loading` counts as visible, not hidden.
  const storefrontVisible = isStorefrontVisible(store?.theme_id, isOwnProfile, catalogReadiness);

  // Body scroll lock while the Store sheet is up, same as any bottom sheet —
  // also keeps sheetTop from drifting out from under the sheet mid-view.
  useBodyScrollLock(activeTab === "store" && !!store && storefrontVisible);

  const tabRow = (
    <ProfileTabStrip
      activeTab={activeTab}
      onSelect={(key) => {
        if (key === "store") previousTabRef.current = activeTab;
        setActiveTab(key);
      }}
      pagerX={pagerX}
      pageWidth={pageWidth}
      tabs={profileTabs}
    />
  );

  const storeSheetOpen = activeTab === "store" && !!store && storefrontVisible;
  const closeStoreSheet = () => setActiveTab(previousTabRef.current);

  // Where the seller setup prompt's button actually goes: not straight to
  // /store, but through the same hamburger menu a seller would use every
  // other time, with the row it would tap lighting up -- so the one time
  // this page shoves them toward their store, they also learn where the
  // door is for next time. 550ms lets the drawer's own 300ms slide-in
  // (below) finish before the row lights, so it doesn't flash mid-slide;
  // the row then stays lit ~450ms, long enough to read as "tapped", before
  // the navigation it's demonstrating actually fires.
  // The welcome tour's last stop: the menu opens with "Oakmonte Store" lit
  // long enough to find it, and stays open for them to tap.
  function openMenuWithStoreLit() {
    setMenuOpen(true);
    tourTimeouts.current.push(
      setTimeout(() => setStoreRowLit(true), 550),
      setTimeout(() => setStoreRowLit(false), 2600),
    );
  }

  // Once per seller per device, only on their own profile, only when they
  // came from the checklist. Latched on, not derived: finishing the tour
  // marks it seen, which mustn't pull it off screen mid-animation. The flag
  // leaves the URL straight away so a reload doesn't restart it.
  const [showWelcome, setShowWelcome] = useState(false);
  useEffect(() => {
    if (!welcome || !ownershipKnown) return;
    if (isOwnProfile && user && !sellerWelcomeSeen(user.id)) setShowWelcome(true);
    void navigate({
      to: "/profile/$username",
      params: { username },
      search: initialTab ? { tab: initialTab } : {},
      replace: true,
    });
  }, [welcome, ownershipKnown, isOwnProfile, user, navigate, username, initialTab]);

  function goToStoreViaMenu() {
    leavingForStore.current = true;
    setSellerPromptOpen(false);
    setMenuOpen(true);
    tourTimeouts.current.push(
      setTimeout(() => setStoreRowLit(true), 550),
      setTimeout(() => {
        setMenuOpen(false);
        setStoreRowLit(false);
        navigate({ to: "/store" });
      }, 1000),
    );
  }

  // The last sheet on this page that the back gesture could not see. It has a
  // scrim, drag-to-dismiss, a scroll lock and a depth cue on the page behind
  // it -- it is an overlay by every other measure -- so swiping back while it
  // was open left the profile entirely instead of closing it.
  useOverlayHistory(storeSheetOpen, closeStoreSheet);

  // Pull down anywhere on the storefront, not just the grab strip, to bring
  // the sheet down with your finger -- but only a gesture that starts with
  // the storefront already scrolled to its top and heads down first. Anything
  // else (scrolling back up through the catalogue, sideways through a tile's
  // photos) is left to the browser. Raw touch listeners rather than framer's
  // drag: once a native scroll claims a touch, pointer events are cancelled,
  // and this needs a non-passive touchmove to claim it first.
  useEffect(() => {
    const el = storeScrollRef.current;
    if (!storeSheetOpen || !el) return;
    let startX = 0;
    let startY: number | null = null;
    let pulling = false;
    let lastY = 0;
    let lastT = 0;
    let velocity = 0; // px/ms, downward positive
    const onStart = (e: TouchEvent) => {
      pulling = false;
      startY = el.scrollTop <= 0 ? e.touches[0].clientY : null;
      startX = e.touches[0].clientX;
    };
    const onMove = (e: TouchEvent) => {
      if (startY === null) return;
      const { clientX, clientY } = e.touches[0];
      const dy = clientY - startY;
      if (!pulling) {
        // The first movement decides: down and more vertical than sideways
        // is ours, anything else goes back to the browser for this touch.
        if (dy <= 0 || Math.abs(clientX - startX) > dy) {
          startY = null;
          return;
        }
        pulling = true;
        lastY = clientY;
        lastT = e.timeStamp;
      }
      e.preventDefault();
      const dt = e.timeStamp - lastT;
      if (dt > 0) velocity = (clientY - lastY) / dt;
      lastY = clientY;
      lastT = e.timeStamp;
      storeSheetY.set(Math.max(0, dy));
    };
    const onEnd = () => {
      if (pulling) {
        if (storeSheetY.get() > 90 || velocity > 0.6) setActiveTab(previousTabRef.current);
        else animate(storeSheetY, 0, { type: "spring", stiffness: 400, damping: 40 });
      }
      startY = null;
      pulling = false;
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [storeSheetOpen, storeSheetY]);

  return (
    <div
      className="min-h-screen bg-chat-bg text-chat-text"
      style={{ fontFamily: "'SF Pro', system-ui, sans-serif" }}
    >
      <motion.div
        // Pushes back slightly while the Store sheet is up, timed to the
        // sheet's own rise/fall — a small Apple-style depth cue so the sheet
        // reads as being on top of something, not just painted over it.
        // Scoped to just this content wrapper, not the page root: framer
        // motion keeps a `transform` inline on whatever it's animating even
        // at rest, and any non-none `transform` on an ancestor becomes the
        // containing block for that ancestor's `position: fixed`
        // descendants — which would silently detach BottomNav, the
        // hamburger panel, ShareProfileOverlay, and the Store sheet itself
        // from the real viewport if this scale lived on the page root.
        animate={{ scale: storeSheetOpen ? 0.97 : 1 }}
        transition={{ duration: 0.32, ease: [0.32, 0.72, 0, 1] }}
      >
        {/* Top bar — pinned. Picks up the name once the big one below has
            scrolled under it. */}
        <div
          ref={topBarRef}
          className="sticky top-0 z-30 flex items-center justify-between gap-3 bg-chat-bg px-6 pt-4 pb-2"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="w-[22px] shrink-0">
              <BackButton />
            </div>
            <span
              aria-hidden={!nameScrolledAway}
              className={`truncate text-[15px] font-bold transition-[opacity,transform] duration-200 ${
                nameScrolledAway ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0"
              }`}
            >
              {profile?.display_name || profile?.personal_username || username}
            </span>
          </div>
          <div className="flex items-center gap-5">
            {ownershipKnown && !isOwnProfile && isFollowing && (
              <button
                onClick={() => setNotifyEnabled((v) => !v)}
                aria-label={notifyEnabled ? "Turn off notifications" : "Turn on notifications"}
                className="transition-transform duration-200 active:scale-90"
              >
                {notifyEnabled ? (
                  <BellRing size={20} className="text-[#FF7300]" />
                ) : (
                  <Bell size={20} />
                )}
              </button>
            )}
            <button onClick={() => setShareOpen(true)} aria-label="Share profile">
              <Share2 size={20} />
            </button>
            {PROFILE_SEARCH_ENABLED && (
              <button
                onClick={() => setSearchOpen((v) => !v)}
                aria-label="Search"
                className="transition-transform duration-200 active:scale-90"
              >
                <Search size={22} className={searchOpen ? "text-[#FF7300]" : "text-chat-text"} />
              </button>
            )}
            {/* Owners switch identity here; visitors use the same button to go
                and look at the seller's store profile (and the store profile
                has the matching button back). One store skips the picker. */}
            {ownershipKnown && store && storeIsSetUp && !store.personal_storefront_only && (
              <button
                onClick={() => {
                  const viewable = stores.filter((s) => !s.personal_storefront_only);
                  if (!isOwnProfile && viewable.length === 1) {
                    void navigate({
                      to: "/store-profile/$storeUsername",
                      params: { storeUsername: viewable[0].store_username },
                    });
                    return;
                  }
                  setStorePickerOpen(true);
                }}
                aria-label={isOwnProfile ? "Switch to store profile" : "View store profile"}
                data-tour="switch-profile"
                className="transition-transform duration-200 active:scale-90"
              >
                <span className="flex h-[26px] w-[26px] items-center justify-center overflow-hidden rounded-full border border-white/60 bg-chat-soft">
                  {storeLogoUrl ? (
                    <img src={storeLogoUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <UserRound size={16} strokeWidth={1.5} className="text-chat-muted" />
                  )}
                </span>
              </button>
            )}
            {ownershipKnown && isOwnProfile && (
              <button
                onClick={() => setMenuOpen(true)}
                aria-label="Menu"
                data-tour="menu"
                className="transition-transform duration-200 active:scale-90"
              >
                <Menu size={22} />
              </button>
            )}
          </div>
        </div>

        {/* Profile info */}
        <div className="flex flex-col items-center gap-4 px-6 mt-2">
          {/* The photo is the share affordance — tapping it opens the full-screen
            share view, same as both references. */}
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            aria-label="Share profile"
            className="transition-transform duration-150 active:scale-95"
          >
            {/* The ref sits on the wrapper so the share sheet can measure the
                avatar whether or not there's a photo yet. */}
            <div
              ref={avatarRef}
              className="flex h-[110px] w-[110px] items-center justify-center overflow-hidden rounded-full border-[3px] border-white bg-chat-soft"
            >
              {profile?.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt={username}
                  loading="eager"
                  className="h-full w-full object-cover"
                />
              ) : (
                <UserRound
                  size={56}
                  strokeWidth={1.5}
                  className="text-chat-muted"
                  aria-label={username}
                />
              )}
            </div>
          </button>
          <div className="text-center">
            <div className="flex items-center justify-center gap-1.5">
              {/* The username from the URL is already the right width and
                almost always the right text, so it stands in while the row
                loads instead of an ellipsis that then jumps to a longer
                name. */}
              <div className="relative">
                <div
                  ref={nameRef}
                  className={`text-[15px] font-bold ${profileLoading ? "opacity-40" : ""}`}
                >
                  {profile?.display_name || profile?.personal_username || username}
                </div>
                {/* Hangs off the name's right edge instead of sitting in the
                  row with it, so the name stays centred under the photo. */}
                {isOwnProfile && (
                  <button
                    onClick={() => navigate({ to: "/edit-profile" })}
                    aria-label="Edit profile"
                    className="absolute left-full top-1/2 ml-1.5 -translate-y-1/2 text-[11px] font-bold text-chat-text/50 hover:text-chat-text transition-colors border border-chat-text/30 hover:border-chat-text/60 rounded-full px-2 py-0.5"
                  >
                    Edit
                  </button>
                )}
              </div>
            </div>
            <div className="text-[11px] font-bold text-chat-muted mt-0.5">
              @{profile?.personal_username || username}
            </div>
            {showSellerStats && (
              <div className="flex items-center justify-center gap-1.5 mt-1.5">
                <div className="flex items-center gap-[2px]">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} size={13} className="fill-[#FF7300] text-[#FF7300]" />
                  ))}
                </div>
                <span className="text-[11px] font-medium">({profile?.rating_count ?? 0})</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-8">
            <Stat value={String(profile?.following_count ?? 0)} label="Following" />
            <Stat value={String(profile?.followers_count ?? 0)} label="Followers" />
            {showSellerStats && (
              <Stat value={String(profile?.sold_items_count ?? 0)} label="Sold Items" />
            )}
          </div>

          {ownershipKnown && !isOwnProfile && (
            <div className="flex items-center gap-2.5">
              <button
                onClick={toggleFollow}
                // Disabled until the follow query resolves: tapping while it
                // defaulted to "Follow" fired an insert on a row that might
                // already exist, and the optimistic flip bounced back.
                //
                // Signed OUT is the exception, and it has to be. With no viewer
                // the query is `enabled: false`, so isPending never stops being
                // true — which left a visitor staring at a permanently greyed
                // Follow button with no way to reach sign-in from it. There's no
                // status to wait on when nobody's signed in; the tap should just
                // take them to sign-in, which toggleFollow already does.
                disabled={followBusy || (!!user && followPending)}
                className={`flex h-11 min-w-[130px] items-center justify-center gap-2 rounded-full px-6 text-[15px] font-semibold transition-colors active:scale-95 disabled:opacity-60 ${
                  isFollowing ? "bg-chat-text/10 text-chat-text" : "bg-chat-text text-chat-inverse"
                }`}
              >
                {isFollowing ? <UserCheck size={18} /> : <UserPlus size={18} />}
                {isFollowing ? "Following" : "Follow"}
              </button>
              <button
                onClick={() => {
                  if (!user) {
                    navigate({ to: "/sign-in" });
                    return;
                  }
                  // Messages is a root tab, so it goes through the same
                  // unwind-then-replace as the bottom nav (routes/README.md).
                  goRoot({
                    to: "/messages",
                    search: { to: profile?.personal_username || username },
                  });
                }}
                aria-label="Message"
                className="flex h-11 items-center justify-center gap-2 rounded-full bg-chat-text/10 px-5 text-[15px] font-semibold text-chat-text transition-transform active:scale-95"
              >
                <PaperPlaneTilt size={18} />
                Message
              </button>
            </div>
          )}

          {profile?.bio && <p className="text-[14px] font-bold text-center">{profile.bio}</p>}
        </div>

        {/* Kept mounted even while the Store sheet is up. Unmounting it there
          hard-cut the pager mid-swipe: releasing a drag onto Store flipped
          storeSheetOpen in the same commit, so the settle spring never drew
          a frame and the content just vanished. The sheet is fixed z-50 over
          this anyway, so it simply settles behind the rising sheet. */}
        {
          <>
            {/* Tab row */}
            <div ref={stripAnchorRef} className="mt-6" />
            <div
              className="sticky z-20 border-b border-chat-border bg-chat-bg"
              style={{ top: topBarH }}
            >
              {tabRow}
            </div>

            {/* Inline search */}
            <div
              className={`grid transition-[grid-template-rows] duration-300 ease-out ${
                searchOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
              }`}
            >
              <div className="overflow-hidden">
                <div
                  className={`px-6 pt-3 pb-1 transition-opacity duration-300 ${
                    searchOpen ? "opacity-100 delay-100" : "opacity-0"
                  }`}
                >
                  <div className="flex items-center gap-2.5 rounded-xl border border-chat-text px-4 py-2.5">
                    <Search size={18} className="text-chat-text shrink-0" />
                    <input
                      ref={searchInputRef}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search"
                      className="w-full bg-transparent text-[16px] placeholder:text-chat-text/50 focus:outline-none"
                    />
                    {searchQuery && (
                      <button onClick={() => setSearchQuery("")} aria-label="Clear search">
                        <X size={16} className="text-chat-text/60" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Content pager. Every tab is a real page in one horizontal
              track that follows the finger 1:1 — see TabPager for what this
              replaces and why. Pages stay mounted, so paging back is
              instant and nothing refetches. */}
            {/* min-height so a short tab (an empty state) can still be
                scrolled to the point where the strip is pinned — otherwise
                switching to it while pinned would yank the header back. */}
            <div className="pb-24" style={{ minHeight: `calc(100dvh - ${topBarH + 48}px)` }}>
              <TabPager
                index={tabIndex}
                count={profileTabs.length}
                onIndexChange={goToTab}
                x={pagerX}
                onPageWidth={setPageWidth}
              >
                {profileTabs.map(({ key }) => (
                  <div key={key} className="px-1 pt-4">
                    {profile && key === "posts" ? (
                      <PostsGrid
                        userId={profile.id}
                        status="published"
                        emptyState={
                          <ProfileTabEmptyState tab="posts" isOwnProfile={isOwnProfile} />
                        }
                      />
                    ) : profile && key === "drafts" && isOwnProfile ? (
                      <PostsGrid
                        userId={profile.id}
                        status="draft"
                        emptyState={<ProfileTabEmptyState tab="drafts" />}
                      />
                    ) : key === "store" && isOwnProfile && !storeIsSetUp ? (
                      <div className="flex flex-col items-center text-center px-8 pt-16 gap-3">
                        <h3 className="text-[16px] font-bold">Set up your store</h3>
                        <p className="text-[13px] text-chat-text/50 max-w-[220px]">
                          Add your products, pickup locations, and storefront look to start selling.
                        </p>
                        <button
                          onClick={() => navigate({ to: "/store" })}
                          className="mt-1 rounded-full bg-chat-text text-chat-inverse px-6 py-2.5 text-[14px] font-semibold"
                        >
                          Set up store
                        </button>
                      </div>
                    ) : (
                      <ProfileTabEmptyState tab={key} isOwnProfile={isOwnProfile} />
                    )}
                  </div>
                ))}
              </TabPager>
            </div>
          </>
        }
      </motion.div>

      {/* Store sheet — Store is the one tab that rises up over the rest of
          the page instead of sitting flat under the tab row like every other
          tab. Swiping INTO it from an adjacent tab still works — that is the
          pager behind it — but once it is up, horizontal gestures stay
          inside: the storefront's tiles are photo carousels, and paging a tab
          out from under someone mid-swipe was the wrong trade. Leaving is a
          tap on the blurred backdrop or a drag down on the grab strip, both
          restoring whichever tab was active before Store was opened. No
          explicit close button by design. */}
      <AnimatePresence>
        {storeSheetOpen && (
          <motion.div
            key="store-sheet-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-40 bg-black/45"
            // Blurs what is painted beneath it rather than filtering the
            // profile page itself. A CSS filter on an ancestor makes that
            // ancestor the containing block for every fixed-position child,
            // which would drop this very sheet out of viewport positioning —
            // and it repaints the whole profile instead of compositing one
            // layer. The black is lighter than it was because the blur is
            // now doing most of the separating.
            style={{ backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)" }}
            onClick={closeStoreSheet}
          />
        )}
        {storeSheetOpen && (
          <motion.div
            key="store-sheet"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ duration: 0.32, ease: [0.32, 0.72, 0, 1] }}
            drag="y"
            dragControls={storeSheetDrag}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            // Elastic stays high, and only downward. Pinned constraints with
            // a near-zero elastic clamp the visible travel to a few px, so
            // the sheet reads as unresponsive even while the drag is being
            // tracked; 0 at the top stops it lifting off the screen edge.
            // Constraints alone spring it back on release, so no
            // dragSnapToOrigin — that would fight the exit animation on the
            // release that actually dismisses.
            dragElastic={{ top: 0, bottom: 0.9 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 90 || info.velocity.y > 600) closeStoreSheet();
            }}
            style={{ top: sheetTop, y: storeSheetY }}
            className="fixed inset-x-0 bottom-0 z-50 flex flex-col overflow-hidden rounded-t-[28px] shadow-[0_-12px_40px_rgba(0,0,0,0.6)]"
          >
            {/* No black strip here on purpose — the theme's own background
                (set on PublicStorefront's outer div, different per theme)
                runs all the way up into the rounded corners. The grabber
                floats over it instead of owning its own row: mix-blend-
                difference gives it contrast against ANY theme color without
                per-theme casing. This strip is also the sheet's drag handle
                (a pull from the scrolled-to-top body works too), so it takes
                pointer events; the pill inside stays inert so the
                whole 36px strip is grabbable, not just the 4px pill. */}
            <div
              onPointerDown={(e) => storeSheetDrag.start(e)}
              style={{ touchAction: "none" }}
              className="absolute inset-x-0 top-0 z-20 flex h-9 cursor-grab justify-center pt-2.5 active:cursor-grabbing"
            >
              <div className="pointer-events-none h-1 w-9 rounded-full bg-white mix-blend-difference" />
            </div>
            {/* Deliberately not a drag target any more. A horizontal drag
                here used to page to the adjacent tab, which made the
                storefront the one place a sideways swipe threw you out of
                what you were looking at — and it competed for the very same
                gesture as the product tiles own photo carousels. Inside the
                sheet, left/right belongs to those carousels alone. */}
            <div ref={storeScrollRef} className="flex-1 overflow-y-auto overscroll-contain">
              {store && <PublicStorefront storeId={store.id} />}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Hamburger side panel */}
      <div
        className={`fixed inset-0 z-50 transition-opacity duration-300 ${
          menuOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        <div className="absolute inset-0 bg-black/40" onClick={() => setMenuOpen(false)} />
        <div
          // Grows out of the hamburger icon's corner instead of sliding in
          // from the screen edge -- scale + fade from a top-right
          // transform-origin, the way an iOS/macOS menu expands from
          // wherever it was tapped, rather than a drawer creeping in from
          // off-screen. The overshoot easing is what gives it that same
          // slight springy settle instead of a flat linear grow.
          className={`absolute right-0 top-0 h-full w-[280px] bg-chat-bg border-l border-chat-text/10 px-5 py-6 origin-top-right transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
            menuOpen ? "scale-100 opacity-100" : "scale-0 opacity-0"
          }`}
        >
          <button onClick={() => setMenuOpen(false)} className="mb-6" aria-label="Close menu">
            <ArrowLeft size={20} />
          </button>

          <div className="text-[12px] uppercase tracking-wide text-chat-text/40 mb-2">
            Creation &amp; business
          </div>
          <MenuRow
            label="Oakmonte Store"
            onClick={() => navigate({ to: "/store" })}
            highlighted={storeRowLit}
          />

          <div className="text-[12px] uppercase tracking-wide text-chat-text/40 mt-6 mb-2">
            Personal
          </div>
          <MenuRow label="Activity centre" onClick={() => navigate({ to: "/activity" })} />
          <MenuRow label="Offline videos" onClick={() => navigate({ to: "/offline-videos" })} />

          <div className="mt-6 pt-4 border-t border-chat-text/10">
            <MenuRow label="Settings and privacy" onClick={() => navigate({ to: "/settings" })} />
          </div>
        </div>
      </div>

      {/* Store switcher — the header's store icon always opens this sheet,
          even for the common case of a single store, rather than jumping
          straight there. One consistent destination regardless of store
          count, instead of the tap meaning something different once a
          seller owns a second store. */}
      <div
        className={`fixed inset-0 z-50 transition-opacity duration-300 ${
          storePickerOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        <div className="absolute inset-0 bg-black/40" onClick={() => setStorePickerOpen(false)} />
        <div
          className={`absolute inset-x-0 bottom-0 min-h-[28vh] rounded-t-[28px] bg-chat-bg border-t border-chat-text/10 transition-transform duration-300 ease-out ${
            storePickerOpen ? "translate-y-0" : "translate-y-full"
          }`}
          style={{ paddingBottom: "var(--oak-nav-clearance, env(safe-area-inset-bottom))" }}
        >
          <div className="flex justify-center pt-2.5 pb-1">
            <div className="h-1 w-9 rounded-full bg-chat-text/25" />
          </div>
          <p className="px-5 pt-2 pb-1 text-[11px] font-semibold text-chat-text/40 uppercase tracking-wide">
            {isOwnProfile ? "Switch to" : "Store profiles"}
          </p>
          <div className="pb-4">
            {stores
              .filter((s) => !s.personal_storefront_only)
              .map((s) => (
                <button
                  key={s.id}
                  type="button"
                  // Deliberately does NOT close the picker here. Closing it in
                  // the same click that navigates tears this button out of the
                  // DOM mid-click and the navigation never fires at all — the
                  // store drawer had the identical bug, and watching
                  // history.pushState from the page showed no push and no
                  // growth in history.length. Leaving the sheet up lets the
                  // route change unmount it a moment later, which also means
                  // useOverlayHistory sees the router has already moved and
                  // correctly leaves its history entry alone.
                  onClick={() =>
                    navigate({
                      to: "/store-profile/$storeUsername",
                      params: { storeUsername: s.store_username },
                    })
                  }
                  className="w-full flex items-center justify-between gap-3 px-5 py-3.5 text-left active:bg-chat-text/5 transition-colors duration-150"
                >
                  <div className="min-w-0">
                    <p className="text-[15px] font-medium text-chat-text truncate">
                      {s.brand_name}
                    </p>
                    <p className="text-[12px] text-chat-text/40">@{s.store_username}</p>
                  </div>
                  <ArrowLeftRight size={16} className="text-chat-text/30 shrink-0" />
                </button>
              ))}
          </div>
        </div>
      </div>

      {/* Bottom nav — shown only when viewing your own profile, and hidden
          while the Store sheet or the store-switcher sheet is up. The Store
          sheet has no use for it and it just crowds the storefront; the
          switcher sheet is a `fixed inset-0` of its own at the same z-50 and,
          rendered after this in the DOM, painted on TOP of the switcher's own
          bottom rows with nothing gating it out -- a seller with more than
          one store could open "Switch to" and find its last row cut off
          behind the floating nav pill. */}
      {isOwnProfile && !storeSheetOpen && !storePickerOpen && !embedded && (
        <BottomNav active="profile" ownUsername={profile?.personal_username || username} />
      )}

      <ShareProfileOverlay
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        avatarUrl={profile?.avatar_url ?? null}
        onEditPhoto={
          isOwnProfile
            ? () => {
                setShareOpen(false);
                void navigate({ to: "/edit-profile" });
              }
            : undefined
        }
        shareUrl={
          typeof window !== "undefined"
            ? `${window.location.origin}/profile/${profile?.personal_username || username}`
            : ""
        }
      />

      {/* One action, on purpose. This used to offer a second button, "Upload or
          create content", which navigated nowhere and only closed the dialog --
          so it was a choice between doing something and doing nothing, dressed
          as a real fork. Deliberately doesn't name the exact outstanding step
          (payout, a pickup location, ...) -- this prompt is a nudge, not a
          status readout, and "Finish store set up" reads the same for every
          seller regardless of which step they're actually on.

          Deliberately not dismissible -- no close button, no tap-outside, no
          Escape, no "Later". A seller who owns a store that can't sell yet has
          one thing to do, and it goes away on its own once the checklist is
          finished. Still a Radix Dialog rather than a hand-rolled sheet so focus
          stays trapped inside it. The classes below only move it to
          the bottom of the screen in the house sheet shape. */}
      {showWelcome && user && (
        <SellerWelcomeTour
          userId={user.id}
          storefrontOpen={storeSheetOpen}
          closeStorefront={closeStoreSheet}
          openMenuWithStoreLit={openMenuWithStoreLit}
        />
      )}
      <Dialog open={sellerPromptOpen && !showWelcome}>
        <DialogContent
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className="[&>button]:hidden left-0 top-auto bottom-0 w-full max-w-none translate-x-0 translate-y-0 gap-0 rounded-t-[28px] rounded-b-none border-0 bg-white p-6 pb-[calc(env(safe-area-inset-bottom)+24px)] text-gray-900 shadow-[0_-20px_60px_rgba(0,0,0,0.18)] duration-300 data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 sm:left-[50%] sm:max-w-sm sm:translate-x-[-50%] sm:rounded-t-[28px] sm:rounded-b-none"
        >
          <DialogHeader className="text-left">
            <DialogTitle className="text-[20px] tracking-[-0.02em]">
              Your store isn&rsquo;t live yet
            </DialogTitle>
            <DialogDescription className="pt-1.5 text-sm leading-5 text-gray-500">
              A few steps left before people can buy from you.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              onClick={goToStoreViaMenu}
              className="oak-motion-control w-full rounded-full bg-black py-4 text-[15px] font-semibold text-white active:scale-[0.98]"
            >
              Finish store set up
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={appPromptOpen} onOpenChange={setAppPromptOpen}>
        <DialogContent className="left-0 top-auto bottom-0 w-full max-w-none translate-x-0 translate-y-0 gap-0 rounded-t-[28px] rounded-b-none border-0 bg-white p-6 pb-[calc(env(safe-area-inset-bottom)+24px)] text-gray-900 shadow-[0_-20px_60px_rgba(0,0,0,0.18)] duration-300 data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 sm:left-[50%] sm:max-w-sm sm:translate-x-[-50%] sm:rounded-t-[28px] sm:rounded-b-none">
          <DialogHeader className="text-left">
            <DialogTitle className="text-[20px] tracking-[-0.02em]">
              Get the Oakmonte app
            </DialogTitle>
            <DialogDescription className="pt-1.5 text-sm leading-5 text-gray-500">
              Put Oakmonte on your home screen for a faster, full-screen experience.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                setAppPromptOpen(false);
                navigate({
                  to: "/get-the-webapp",
                  search: { intent: accountType === "curator" ? "curator" : "creator" },
                });
              }}
              className="oak-motion-control w-full rounded-full bg-black py-4 text-[15px] font-semibold text-white active:scale-[0.98]"
            >
              Get the app
            </button>
            <button
              type="button"
              onClick={() => setAppPromptOpen(false)}
              className="oak-motion-control w-full rounded-full py-3 text-[15px] font-medium text-gray-500"
            >
              Not now
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

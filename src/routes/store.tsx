import { createFileRoute, Outlet, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { useCallback, useState, useEffect } from "react";
import {
  Menu,
  Plus,
  X,
  Home,
  ShoppingBag,
  Package,
  TrendingUp,
  Tag,
  Wallet,
  Gift,
  Globe,
  Settings,
  ArrowLeftCircle,
  Store as StoreIcon,
  MessageCircleReply,
} from "lucide-react";
import { INSTAGRAM_REPLIES_ENABLED } from "@/lib/features";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { useSession } from "@/hooks/use-session";
import { useActiveStore } from "@/hooks/use-own-store";
import { BottomNav } from "@/components/BottomNav";
import { StoreHeaderProvider } from "@/context/store-header-provider";
import { useStoreHeader } from "@/hooks/use-store-header";
import { useLockedBanner } from "@/components/LockedBanner";
import { StoreNavHideContext, StoreSetupLookContext } from "@/components/store/store-nav";

export const Route = createFileRoute("/store")({
  // theme-color is NOT declared here any more. The dashboard needs a different
  // value per colour scheme, which takes two <meta> tags distinguished by their
  // `media` attribute — and TanStack dedupes meta by `name` alone, so a pair
  // declared here would collapse into whichever was listed last. RootShell in
  // __root.tsx renders the pair directly instead; see the comment there.
  //
  // This one stays, and still works the old way: a leaf route's head() wins a
  // `name` collision against the root's, so this overrides the root's "light".
  // It is the meta half of the `color-scheme` CSS declaration in styles.css —
  // some engines honour the tag more reliably than the declaration for native
  // form-control theming, which is why both exist.
  head: () => ({
    meta: [
      { name: "color-scheme", content: "light dark" },
      // Belt and braces, and it costs one line. RootShell's media pair is
      // emitted ahead of <HeadContent />, so by the spec's "first tag whose
      // media matches" rule it always wins here and this is never consulted.
      // But without it the root's #000000 is what HeadContent would emit for
      // the dashboard, and a black theme-color reachable on a white screen is
      // the precise bug that shipped twice already. Overriding it to white
      // means the dashboard renders correctly even under a browser that
      // resolved these in the opposite order.
      { name: "theme-color", content: "#ffffff" },
    ],
    // Fraunces is loaded HERE rather than in __root.tsx, mirroring how the
    // landing route scopes Archivo Black to itself. CLAUDE.md's font rule is
    // that only core faces load on every route, and this face is used on
    // /store/* and nowhere else -- the feed and the camera must not pay for it.
    //
    // On this route rather than store.index.tsx because the empty-state
    // headlines it renders also appear on /store/orders, /store/customers and
    // /store/growth.
    //
    // Axis ranges are narrowed to what the two .sd-* classes actually request
    // (see styles.css). If the transferred size ever exceeds ~120KB, swap to
    // Instrument Serif 400 and accept the single weight -- this is a seller's
    // most-opened screen and often on a slow connection.
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght,SOFT,WONK@24..36,500..600,20..30,0..1&display=swap",
      },
    ],
  }),
  component: StoreLayout,
});

const NAV_ITEMS = [
  { label: "Home", to: "/store", icon: Home },
  { label: "Orders", to: "/store/orders", icon: ShoppingBag },
  { label: "Products", to: "/store/products", icon: Package },
  { label: "Growth", to: "/store/growth", icon: TrendingUp },
  { label: "Discounts", to: "/store/discounts", icon: Tag },
  { label: "Finance", to: "/store/finance", icon: Wallet },
  { label: "Domain", to: "/store/domain", icon: Globe },
  ...(INSTAGRAM_REPLIES_ENABLED
    ? [{ label: "Instagram replies", to: "/store/instagram", icon: MessageCircleReply } as const]
    : []),
  { label: "Invite sellers", to: "/store/invite", icon: Gift },
  { label: "Settings", to: "/settings", icon: Settings },
  // Store themes and Pickup locations are deliberately NOT here. They belong to
  // the store home only (the Edit store button and Quick actions on the
  // dashboard, and the setup checklist before that) -- Diadem's call. Keeping
  // them out of this layout also keeps the pickup-location sheet out of the
  // module graph of every other /store screen.
];

function StoreLayoutInner() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  useOverlayHistory(drawerOpen, closeDrawer);

  // Close the drawer when the route has actually changed, NOT in the click that
  // starts the navigation.
  //
  // Every link in here used to carry onClick={() => setDrawerOpen(false)}, which
  // tore the drawer down in the middle of the same click that was supposed to
  // navigate — and the navigation then never happened at all. Watching
  // history.pushState from the page confirmed it: clicking "Return to profile"
  // produced no push, and history.length never grew.
  //
  // It is also what made the overlay's history entry impossible to clean up
  // correctly, since at cleanup time the router had not committed anywhere yet
  // and the sheet looked like it had been dismissed in place.
  //
  // Driving it off the committed pathname instead means the close always
  // happens after the navigation, so neither problem can arise. The backdrop
  // and the X still close it directly — those really are dismissals in place.
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // A screen opened from the setup checklist (?checklist=true): the setup
  // look -- blue wash, grey header -- so every step reads as one flow.
  const checklistParam = useRouterState({
    select: (s) => (s.location.search as { checklist?: unknown }).checklist === true,
  });
  // ...or a page asking for it (the checklist itself, useStoreSetupLook).
  const [setupLookers, setSetupLookers] = useState(0);
  const askSetupLook = useCallback(() => {
    setSetupLookers((n) => n + 1);
    return () => setSetupLookers((n) => n - 1);
  }, []);
  const setupStep = checklistParam || setupLookers > 0;
  // Pages with a bottom bar of their own hide the nav while it's up
  // (useHideStoreNav); a count, so overlapping asks can't reshow it early.
  const [navHiders, setNavHiders] = useState(0);
  const hideNav = useCallback(() => {
    setNavHiders((n) => n + 1);
    return () => setNavHiders((n) => n - 1);
  }, []);
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);
  const { user } = useSession();
  const [username, setUsername] = useState<string | null>(null);
  const { store, stores, setActiveId } = useActiveStore();
  const navigate = useNavigate();
  // Leaves the page first: a product half typed for one store must not still be
  // open, and saveable, once the app is on another.
  async function switchStore(id: string) {
    if (id === store?.id) return closeDrawer();
    if (pathname.replace(/\/$/, "") === "/store") {
      setActiveId(id);
      return closeDrawer();
    }
    await navigate({ to: "/store" });
    if (window.location.pathname.replace(/\/$/, "") === "/store") setActiveId(id);
  }
  const { rightAction } = useStoreHeader();
  const { banner: lockedBanner, showLocked } = useLockedBanner();

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    supabase
      .from("profiles")
      .select("personal_username")
      .eq("id", user.id)
      .single()
      .then(({ data }) => {
        if (!cancelled && data) setUsername(data.personal_username);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  return (
    <div className={`min-h-dvh text-sd-ink ${setupStep ? "sd-step-bg" : "bg-sd-bg"}`}>
      <div
        className={`fixed inset-x-0 top-0 z-30 px-4 h-14 flex items-center justify-between ${
          setupStep ? "sd-step-header" : "bg-sd-surface border-b border-sd-line"
        }`}
      >
        <button
          onClick={() => setDrawerOpen(true)}
          className="-ml-2.5 grid h-11 w-11 place-items-center oak-motion-control active:scale-90"
          aria-label="Open menu"
        >
          <Menu size={22} />
        </button>
        {/* The title, not a control. This used to be a bare native <select>
            acting as the page title, which was the only way to switch store.
            Switching now lives in two better places -- the identity block on the
            dashboard home, and the drawer below, which reaches it from every
            screen -- and keeping the select as well would have put two
            switchers that look nothing alike on the same page. */}
        <span className="font-semibold text-sm">{store?.brand_name ?? "Oakmonte Store"}</span>
        <div className="flex items-center justify-end min-w-[28px]">{rightAction}</div>
      </div>

      {/* The tab bar on every /store page, so the rest of the app is always
          one tap away -- except while the drawer or a page's own bottom bar
          is up. pb-28 keeps the end of each page clear of it. */}
      <div className="pt-14 pb-28">
        <StoreNavHideContext.Provider value={hideNav}>
          <StoreSetupLookContext.Provider value={askSetupLook}>
            <Outlet />
          </StoreSetupLookContext.Provider>
        </StoreNavHideContext.Provider>
      </div>
      {lockedBanner}
      {!drawerOpen && navHiders === 0 && (
        <BottomNav active="store" ownUsername={username ?? undefined} />
      )}

      {drawerOpen && (
        <div className="fixed inset-0 z-40">
          <div
            className="absolute inset-0 bg-black/50 animate-in fade-in duration-200"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="absolute left-0 top-0 bottom-0 w-72 bg-black text-white border-r border-white/30 px-2 py-4 flex flex-col animate-in slide-in-from-left duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)]">
            <div className="flex items-center justify-between px-3 mb-4">
              <span className="text-sm text-gray-400">Menu</span>
              <button
                onClick={() => setDrawerOpen(false)}
                aria-label="Close menu"
                className="-mr-2 grid h-11 w-11 place-items-center oak-motion-control active:scale-90"
              >
                <X size={20} />
              </button>
            </div>

            {/* The scrolling region. `flex-1` takes the space the header and the
                footer below do not, and `min-h-0` is what actually lets it
                scroll — without it a flex child refuses to shrink past its
                content and the list just overflows the panel silently, which is
                what it was doing with nine items on a short screen.
                `overscroll-contain` stops a flick at the end of the list
                scrolling the page underneath. The native scrollbar track is
                already hidden globally, see styles.css. */}
            <nav className="flex min-h-0 shrink flex-col gap-1 overflow-y-auto overscroll-contain">
              {NAV_ITEMS.map(({ label, to, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  className="flex shrink-0 items-center gap-3.5 px-3 py-4 rounded-xl hover:bg-white/10 text-base transition-colors duration-150"
                  activeProps={{ className: "bg-white/10" }}
                  activeOptions={{ exact: true }}
                >
                  <Icon size={20} />
                  {label}
                </Link>
              ))}
            </nav>

            {/* Switching store from any screen, and adding another one. The
                dashboard's identity block does both too, but only on Home. The
                list scrolls by itself, so a seller with many stores can still
                reach what's under it. */}
            {store && (
              <div className="mt-3 flex min-h-[132px] shrink flex-col overflow-y-auto overscroll-contain border-t border-white/30 pt-3">
                <p className="px-3 pb-1 text-[11px] font-bold uppercase tracking-[0.08em] text-gray-500">
                  Your stores
                </p>
                {stores.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-current={s.id === store.id ? "true" : undefined}
                    onClick={() => void switchStore(s.id)}
                    className={`flex w-full shrink-0 items-center gap-3.5 px-3 py-3 rounded-xl text-left text-sm transition-colors duration-150 hover:bg-white/10 ${
                      s.id === store.id ? "bg-white/10" : "text-gray-300"
                    }`}
                  >
                    <StoreIcon size={18} />
                    <span className="truncate">{s.brand_name}</span>
                  </button>
                ))}
                <Link
                  to="/name-your-store"
                  search={{ new: true }}
                  className="flex w-full shrink-0 items-center gap-3.5 rounded-xl px-3 py-3 text-sm text-gray-300 transition-colors duration-150 hover:bg-white/10"
                >
                  <Plus size={18} />
                  Add a store
                </Link>
              </div>
            )}

            {/* Stays pinned below the scrolling list rather than scrolling away
                with it. oak-safe-bottom keeps it clear of the home indicator in
                the installed app, where this panel runs to the physical edge. */}
            {/* Right after the list at a fixed gap, not pinned to the panel's
                bottom edge (where the tab bar sat on top of it). */}
            <div className="shrink-0 mt-3 pt-3 border-t border-white/30 oak-safe-bottom">
              {/* Sellers-only: the rest of Oakmonte (the shopper side) isn't
                  open yet, so this only says so. */}
              <button
                type="button"
                onClick={() => showLocked("Not yet authorised")}
                className="flex w-full items-center gap-3.5 px-3 py-4 rounded-xl hover:bg-white/10 text-base text-gray-300 transition-colors duration-150"
              >
                <ArrowLeftCircle size={20} />
                Return to Oakmonte
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StoreLayout() {
  return (
    <StoreHeaderProvider>
      <StoreLayoutInner />
    </StoreHeaderProvider>
  );
}

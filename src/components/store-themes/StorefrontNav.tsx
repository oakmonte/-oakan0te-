import { useContext, useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ChevronLeft, ExternalLink, Search, Share2, ShoppingBag } from "lucide-react";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { useStoreHandle } from "@/hooks/use-store-handle";
import { shareableStoreUrl, storefrontUrl } from "@/lib/store-host";
import { isNativeApp } from "@/lib/native/platform";
import { isIOS } from "@/lib/platform";
import { isStandalone } from "@/lib/standalone";
import { GLASS_RIM, glassLens, glassLight } from "@/lib/liquid-glass";
import { useBack } from "@/hooks/use-back";
import { ReportContentButton } from "@/components/ReportContentButton";
import shopIcon from "@/assets/Store.svg";
import homeIcon from "@/assets/Home.svg";
import messagesIcon from "@/assets/messages.svg";
import { StorefrontSearchContext } from "./live-storefront";
import { isDark } from "./theme-spec";

export type StorefrontTab = "shop" | "home" | "messages";

/** The storefront's own navigation. On a phone: Shop, Home, Messages in a glass
 *  pill along the bottom. From `md` up (a laptop or tablet): a top bar with the
 *  brand, the same three tabs, and search / cart / share. Rendered by
 *  PublicStorefront, so the seller's preview (Home tab) and the real website
 *  get the same navigation. The preview adds a back button and an Open website
 *  button; the website doesn't need either -- it is the website. */
export function StorefrontNav({
  storeId,
  active,
  overPage = false,
  showFeed,
  showMessages,
  onSelect,
  preview,
  brandName,
  logo,
  barBg,
}: {
  storeId: string;
  /** Shop is the storefront page, Home the store's content feed, Messages
   *  the one contact a buyer needs (StorefrontMessages). */
  active: StorefrontTab;
  /** A product or collection page is open: the bar sits above it (those
   *  pages are z-80/90; dialogs and notices over them are higher still). */
  overPage?: boolean;
  /** The seller can turn the feed or messages off (Settings -> Store). */
  showFeed: boolean;
  showMessages: boolean;
  onSelect: (tab: StorefrontTab) => void;
  preview: boolean;
  /** The desktop bar's brand mark, and the colour it sits on (the page's own
   *  ground, so the bar reads as part of the page). */
  brandName: string;
  logo: string | null;
  barBg: string;
}) {
  const { back } = useBack({ to: "/store" });
  const navigate = useNavigate();
  const search = useContext(StorefrontSearchContext);
  const [searchOpen, setSearchOpen] = useState(false);
  const storeUsername = useStoreHandle(storeId);

  const allTabs: { key: StorefrontTab; label: string; icon: string }[] = [
    { key: "shop", label: "Shop", icon: shopIcon },
    { key: "home", label: "Feed", icon: homeIcon },
    { key: "messages", label: "Messages", icon: messagesIcon },
  ];
  const tabs = allTabs.filter(
    ({ key }) => (key !== "home" || showFeed) && (key !== "messages" || showMessages),
  );

  const round =
    "pointer-events-auto grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full text-black active:scale-[0.94] transition-transform duration-150";

  // Desktop top bar colours come from the page ground, the same derivation
  // StoreFooter uses, so it reads on light and dark themes alike.
  const dark = isDark(barBg);
  const ink = dark ? "#ffffff" : "#111111";
  const muted = dark ? "rgba(255,255,255,0.62)" : "rgba(17,17,17,0.58)";
  const line = dark ? "rgba(255,255,255,0.12)" : "rgba(17,17,17,0.1)";
  const iconBtn =
    "grid h-12 w-12 place-items-center rounded-full transition-opacity hover:opacity-70";

  return (
    <>
      {/* Fixed rather than in the flow so one component serves every tab;
          PublicStorefront leaves a matching 64px spacer under it. */}
      <header
        // Switched off 2026-10-20: desktop uses the phone layout's glass pill
        // (below, wider) instead. Put md:block back to bring the bar back.
        className="fixed inset-x-0 top-0 z-40 hidden border-b backdrop-blur-md"
        style={{ background: barBg, borderColor: line, color: ink }}
      >
        <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-6 px-8">
          {preview && (
            <button
              type="button"
              onClick={back}
              aria-label="Back"
              className={`${iconBtn} -ml-2`}
              style={{ color: muted }}
            >
              <ChevronLeft size={22} strokeWidth={2.2} />
            </button>
          )}
          <div className="flex min-w-0 items-center gap-3">
            {logo ? (
              <img
                src={logo}
                alt=""
                className="h-9 w-auto max-w-[120px] rounded-md object-contain"
              />
            ) : (
              <span
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border text-[16px] font-bold"
                style={{ borderColor: line }}
              >
                {brandName.charAt(0).toUpperCase()}
              </span>
            )}
            <span className="truncate text-[16px] font-bold">{brandName}</span>
          </div>

          <nav aria-label="Store" className="mx-auto flex items-center gap-8">
            {tabs.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => onSelect(key)}
                aria-current={active === key ? "page" : undefined}
                className="border-b-2 py-1.5 text-[14px] font-medium tracking-[0.04em] transition-colors"
                style={{
                  borderColor: active === key ? ink : "transparent",
                  color: active === key ? ink : muted,
                }}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-1" style={{ color: muted }}>
            {searchOpen && (
              <div
                className="mr-1 flex h-10 w-[260px] items-center gap-2 rounded-full border px-3.5"
                style={{ borderColor: line, color: ink }}
              >
                <Search size={16} strokeWidth={2} style={{ color: muted }} />
                <input
                  autoFocus
                  value={search?.query ?? ""}
                  onChange={(e) => search?.setQuery(e.target.value)}
                  placeholder="Search this store"
                  aria-label="Search this store"
                  className="min-w-0 flex-1 bg-transparent text-[14px] outline-none"
                />
              </div>
            )}
            <button
              type="button"
              aria-label="Search products"
              onClick={() => {
                if (active !== "shop") onSelect("shop");
                setSearchOpen((v) => !v);
                if (searchOpen) search?.setQuery("");
              }}
              className={iconBtn}
            >
              <Search size={23} strokeWidth={2} fill={searchOpen ? "currentColor" : "none"} />
            </button>
            <button
              type="button"
              aria-label="Cart"
              onClick={() => void navigate({ to: "/cart" })}
              className={iconBtn}
            >
              <ShoppingBag size={23} strokeWidth={2} />
            </button>
            <button
              type="button"
              aria-label="Share"
              onClick={() => {
                void navigator.share?.({ url: shareableStoreUrl(storeUsername) }).catch(() => {});
              }}
              className={iconBtn}
            >
              <Share2 size={23} strokeWidth={2} />
            </button>
            {preview && storeUsername ? (
              <a
                href={storefrontUrl(storeUsername)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => openWebsite(e, storeUsername)}
                aria-label="Open website"
                className={iconBtn}
              >
                <ExternalLink size={23} strokeWidth={2} />
              </a>
            ) : null}
          </div>
        </div>
      </header>

      <nav
        className={`pointer-events-none fixed inset-x-0 bottom-0 flex items-center justify-between gap-3 px-4 md:mx-auto md:max-w-[760px] ${
          // On a short screen it would cover the price and the buy buttons.
          overPage ? "z-[91] [@media(max-height:600px)]:hidden" : "z-40"
        }`}
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
      >
        {preview ? (
          <button
            type="button"
            onClick={back}
            aria-label="Back"
            className={`${GLASS_RIM} ${round}`}
            style={glassLight}
          >
            <ChevronLeft size={26} strokeWidth={2.4} />
          </button>
        ) : !preview && !overPage ? (
          <ReportContentButton
            kind="store"
            targetId={storeId}
            iconOnly
            className={`${GLASS_RIM} ${round}`}
            style={glassLight}
          />
        ) : (
          <span className="w-[52px]" />
        )}

        <div
          // Only the shop left: nothing to switch between, so no pill.
          className={`${GLASS_RIM} pointer-events-auto relative h-[64px] items-center rounded-full p-[5px] ${tabs.length < 2 ? "hidden" : "flex"}`}
          style={glassLight}
        >
          {tabs.map(({ key, label, icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => onSelect(key)}
              aria-label={label}
              aria-current={active === key ? "page" : undefined}
              // Wider tabs on a laptop: same pill, more room per tab.
              className="relative flex h-full w-[64px] flex-col items-center justify-center gap-[3px] md:w-[104px]"
            >
              {active === key && (
                <motion.span
                  layoutId={`storefront-nav-lens-${storeId}`}
                  className={`${GLASS_RIM} absolute inset-0 rounded-full`}
                  style={glassLens}
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                />
              )}
              <motion.img
                src={icon}
                alt=""
                animate={{ scale: active === key ? 1.08 : 1, opacity: active === key ? 1 : 0.55 }}
                whileTap={{ scale: 0.86 }}
                transition={{ type: "spring", stiffness: 320, damping: 20, mass: 0.6 }}
                className="relative"
                style={{ width: 22, height: 22, filter: "brightness(0)" }}
              />
              {/* The tab's name under its icon, dimmed with it. */}
              <motion.span
                aria-hidden
                animate={{ opacity: active === key ? 1 : 0.55 }}
                transition={{ duration: 0.2 }}
                className="relative text-[10.5px] font-semibold leading-none tracking-[-0.01em] text-black"
              >
                {label}
              </motion.span>
            </button>
          ))}
        </div>

        {preview && storeUsername ? (
          <a
            href={storefrontUrl(storeUsername)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => openWebsite(e, storeUsername)}
            aria-label="Open website"
            className={`${GLASS_RIM} ${round}`}
            style={glassLight}
          >
            <ExternalLink size={22} strokeWidth={2.3} />
          </a>
        ) : (
          <span className="w-[52px]" />
        )}
      </nav>
    </>
  );
}

/** Open website: the store's real address in the phone's own browser (Safari,
 *  Chrome), not a page inside Oakmonte.
 *
 *  - Android/iOS app: leaving our host hands the page to the system browser
 *    (OakmonteWebViewClient), so the link navigates there.
 *  - Oakmonte installed to an iPhone's home screen: iOS shows any outside
 *    link in a Safari panel over the web app, and a web app can't open Safari
 *    itself -- except through the x-safari-https:// address iOS 17+ hands to
 *    Safari. Tried first; if Safari hasn't taken over within a second (older
 *    iOS), the link opens the usual way, in the panel.
 *  - Any other browser: a new tab (the <a target="_blank"> itself). */
function openWebsite(e: { preventDefault: () => void }, storeUsername: string) {
  const url = storefrontUrl(storeUsername);
  if (isNativeApp()) {
    e.preventDefault();
    window.location.href = url;
    return;
  }
  if (!(isIOS() && isStandalone())) return;
  e.preventDefault();
  let left = false;
  const onHide = () => {
    if (document.visibilityState === "hidden") left = true;
  };
  document.addEventListener("visibilitychange", onHide);
  window.location.href = `x-safari-${url}`;
  window.setTimeout(() => {
    document.removeEventListener("visibilitychange", onHide);
    if (!left) window.open(url, "_blank", "noopener");
  }, 1000);
}

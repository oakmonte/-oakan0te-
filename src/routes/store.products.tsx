import { createFileRoute } from "@tanstack/react-router";
import { useHideStoreNav } from "@/components/store/store-nav";
import { useState } from "react";
import { motion, useMotionValue, useTransform } from "framer-motion";
import { TabPager } from "@/components/profile/TabPager";
import { ProductsPanel } from "@/components/store/products/ProductsPanel";
import { CollectionsPanel } from "@/components/store/products/CollectionsPanel";
import { DropsPanel } from "@/components/store/products/DropsPanel";
import { DROPS_ENABLED } from "@/lib/drops";
import { DesktopPanel } from "@/components/store/DesktopPanel";

const TOP_TABS = ["Products", "Collections", "Drops"] as const;
type TopTab = (typeof TOP_TABS)[number];

export const Route = createFileRoute("/store/products")({
  validateSearch: (search: Record<string, unknown>): { checklist?: boolean; tab?: TopTab } => ({
    checklist: search.checklist === true || search.checklist === "true" ? true : undefined,
    tab: TOP_TABS.includes(search.tab as TopTab) ? (search.tab as TopTab) : undefined,
  }),
  component: StoreProducts,
});

function StoreProducts() {
  const { checklist, tab } = Route.useSearch();
  // Arrived from the setup checklist: a focused step, no nav bar.
  useHideStoreNav(!!checklist);
  // Only read as the *initial* tab -- the New/Edit Drop and New Collection
  // forms land back here via ?tab=Drops/Collections so the seller doesn't
  // reappear on Products after finishing something in another tab. Once
  // mounted, which tab is active is purely local state, driven by either a
  // tap on the strip or a swipe through TabPager.
  const [topTab, setTopTab] = useState<TopTab>(tab ?? "Products");
  const activeIndex = TOP_TABS.indexOf(topTab);

  // Shared with TabPager, same wiring as ProfileTabStrip/TabPager on
  // /profile/$username -- the indicator below reads the pager's own motion
  // value, so it tracks the finger through a swipe instead of only snapping
  // into place after release.
  const pagerX = useMotionValue(0);
  const [pageWidth, setPageWidth] = useState(0);
  const slotWidth = pageWidth / TOP_TABS.length;
  const indicatorX = useTransform(pagerX, (v) => (pageWidth ? (-v / pageWidth) * slotWidth : 0));

  return (
    <DesktopPanel>
      <div className="pt-5 pb-24 md:pt-0 md:pb-8">
        {/* Sticks under the dashboard's 56px header; the panels' own filters
          stick under this, so only the lists scroll. */}
        <div
          className={`sticky top-14 z-20 flex border-b border-sd-line px-4 ${checklist ? "sd-step-sticky" : "bg-sd-bg"}`}
        >
          <motion.span
            aria-hidden
            className="absolute bottom-0 h-[2.5px] rounded-full bg-sd-ink"
            style={{ width: slotWidth ? slotWidth - 8 : 0, left: 4, x: indicatorX }}
          />
          {TOP_TABS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTopTab(t)}
              aria-current={topTab === t ? "page" : undefined}
              className={`oak-tap flex-1 py-3 text-center text-[15px] transition-colors duration-200 ${
                topTab === t ? "font-semibold text-sd-ink" : "font-medium text-sd-ink-muted"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <TabPager
          index={activeIndex}
          count={TOP_TABS.length}
          onIndexChange={(next) => setTopTab(TOP_TABS[next])}
          x={pagerX}
          onPageWidth={setPageWidth}
          // Without this, the drag surface is only as tall as the active tab's
          // own content -- an empty or single-item list leaves most of the
          // screen un-swipeable below it. Roughly the header (56px) + this
          // page's own top padding and tab strip (~68px) + its bottom padding
          // (96px) subtracted from the viewport, so the pager reaches close to
          // the screen edge on any tab regardless of how little it holds.
          minHeight="calc(100dvh - 220px)"
        >
          {TOP_TABS.map((t) => (
            <div key={t} className="px-4 pt-5">
              {t === "Products" ? (
                <ProductsPanel checklist={checklist} />
              ) : t === "Collections" ? (
                <CollectionsPanel />
              ) : DROPS_ENABLED ? (
                <DropsPanel />
              ) : (
                // Built, but off until sellers can take payment -- see
                // DROPS_ENABLED in src/lib/drops.ts.
                <div className="flex flex-col items-center gap-2 py-16 text-center animate-in fade-in duration-300">
                  <p className="text-[17px] font-semibold text-sd-ink">
                    Drops will be available soon
                  </p>
                  <p className="max-w-[280px] text-[14px] leading-relaxed text-sd-ink-faint">
                    You'll be able to group collections and products into a timed drop.
                  </p>
                </div>
              )}
            </div>
          ))}
        </TabPager>
      </div>
    </DesktopPanel>
  );
}

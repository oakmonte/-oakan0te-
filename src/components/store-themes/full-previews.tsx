import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  LiveStorefrontContext,
  StorefrontStoreIdContext,
  StorefrontPagesContext,
  StorefrontSearchContext,
} from "./live-storefront";
import { usePaintChrome } from "@/lib/paint-chrome";
import { StorefrontNav, type StorefrontTab } from "./StorefrontNav";
import { StorefrontFeed } from "./StorefrontFeed";
import { StorefrontMessages } from "./StorefrontMessages";
import { AnonymousBuyerBanner } from "./AnonymousBuyerBanner";
import { BuyerSignInSheet } from "./BuyerSignInSheet";
import { StorefrontChatContext, useStorefrontBuyer } from "@/lib/buyer-session";
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  Crown,
  Flame,
  Gem,
  Heart,
  Hexagon,
  Layers,
  LayoutGrid,
  Leaf,
  Moon,
  Pencil,
  Plus,
  Check as CheckIcon,
  Redo2,
  ShieldCheck,
  Sparkles,
  Stars,
  Undo2,
  X,
  Zap,
  Cpu,
  Monitor,
  Smartphone,
} from "lucide-react";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { rememberGround } from "@/lib/store-ground";
import { groundOfTheme } from "./theme-ground";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { THEMES, type Theme, type ThemeId } from "./types";
import { readableTextColor } from "./colors";
import {
  CollectionsGrid,
  FooterTeaser,
  HeroSlideshow,
  LayoutBlocks,
  PhoneHeader,
  PromoBanner,
  DROP_EYEBROW,
  StatsRow,
} from "./full-preview-blocks";
import { ThemeText } from "./EditableText";
import { HERO_SLIDESHOW_IMAGES } from "./hero-placeholders";
import { ThemeSpecFull } from "./ThemeSpecFull";
import { specForTheme } from "./theme-specs";
import {
  createInitialEditState,
  MAX_SLIDESHOW_IMAGES,
  REMOVABLE_BLOCK_LABELS,
  type RemovableBlockId,
  type ThemeEditingProps,
  type ThemeEditState,
} from "./edit-types";
import {
  RETIRED_BLOCKS,
  pickableLayouts,
  sameLiveOrder,
  blocksBelowGrid,
  resolveStickyBottom,
  stickyOptionAvailable,
  type ArrangeableBlockId,
} from "./layout-presets";
import { useStoreCatalogReadiness } from "@/hooks/use-store-catalog-readiness";
import { useStoreLiveDrop } from "@/hooks/use-store-live-drop";
import { useThemeCustomization } from "./useThemeCustomization";
import { useStoreTheme } from "./useStoreTheme";
import { useActiveStore } from "@/hooks/use-own-store";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { startBackgroundUpload, onBackgroundUploadDone } from "@/lib/background-upload";
import { saveStoreLogoUrl } from "@/lib/store-logo";
import { prefetchStoreFeed } from "@/components/feed/PostFeed";
import { useSession } from "@/hooks/use-session";
import { useHideStoreNav } from "@/components/store/store-nav";
import { useStorefrontSeed } from "@/lib/storefront-seed";
import { useAfterPageLoad } from "@/hooks/use-after-page-load";

function noop() {}

// Shallow on purpose: every updater copies only the field it changes, so an
// untouched field keeps its identity and a real change never compares equal.
function sameEditState(a: ThemeEditState, b: ThemeEditState): boolean {
  return (Object.keys(a) as (keyof ThemeEditState)[]).every((k) => a[k] === b[k]);
}

// One bespoke "full preview" per theme: shared blocks (header, stats,
// features, collections, promo, footer) handle the repeated storefront
// structure, while each theme still owns its hero section and background
// decoration so they read as genuinely different templates, not reskins.
//
// Every theme function accepts one optional `editing` prop (see
// edit-types.ts). When present and `isEditing`, the theme builds a lookup of
// its four reorderable blocks (stats/collections/promo/footer) and renders
// them in whatever order the active layout preset specifies, instead of a
// fixed sequence — the theme still owns every block's colors/copy, only the
// order becomes data-driven (see LayoutBlocks).

// What each block is called in the stick-to-page question.
const BLOCK_NOUNS: Record<ArrangeableBlockId, string> = {
  stats: "follower count",
  collections: "collections",
  promo: "drop banner",
  footer: "community section",
};

// "a", "a and b", "a, b and c".
function listJoin(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

// The page colour behind a hand-written theme, for LayoutBlocks' sticky
// strip. Read from THEMES, the same value the picker's swatch shows, so the
// strip can never disagree with the theme it sits in.
function themeBackground(id: ThemeId): string {
  return THEMES.find((t) => t.id === id)?.background ?? "#000000";
}

function MotionGridFull({
  editing,
  storeId,
  brandName,
}: {
  editing?: ThemeEditingProps;
  storeId: string | null;
  brandName: string;
}) {
  const hidden = editing?.hiddenBlocks ?? [];
  const text = editing?.text ?? {};

  const blocks: Partial<Record<ArrangeableBlockId, ReactNode>> = {
    stats: !hidden.includes("stats") && (
      <StatsRow
        clusterColors={["#b673ff", "#722ee8", "#3a1a63"]}
        followersLabel={text.statsFollowersText ?? "followers love this store"}
        storeId={storeId}
        cardBg="#09070d"
        mutedColor="rgba(255,255,255,0.55)"
        editing={editing}
      />
    ),
    collections: (
      <CollectionsGrid
        textColor="#fff"
        mutedColor="rgba(255,255,255,0.5)"
        tileBg="rgba(255,255,255,0.04)"
        accent="#9c4dff"
        editing={editing}
        storeId={storeId}
        fallbackItems={[
          { icon: <Zap size={18} />, label: "New Arrivals", count: 12 },
          { icon: <ShieldCheck size={18} />, label: "Graphic Tees", count: 32 },
          { icon: <Sparkles size={18} />, label: "Accessories", count: 18 },
          { icon: <Flame size={18} />, label: "Outerwear", count: 22 },
        ]}
        fallbackProducts={[
          { icon: <Zap size={18} />, name: "Oxy Tee", price: 18000 },
          { icon: <ShieldCheck size={18} />, name: "Run It Cap", price: 9500 },
          { icon: <Sparkles size={18} />, name: "State Bag", price: 32000 },
          { icon: <Flame size={18} />, name: "Blackout Hoodie", price: 45000 },
        ]}
      />
    ),
    promo: !hidden.includes("promo") && (
      <PromoBanner
        eyebrow={text.promoEyebrow ?? DROP_EYEBROW}
        storeId={storeId}
        accent="#c9a3ff"
        cardBg="rgba(156,77,255,0.08)"
        textColor="#fff"
        editing={editing}
      />
    ),
    footer: !hidden.includes("footer") && (
      <FooterTeaser
        label={text.footerLabel ?? "Community fits"}
        storeId={storeId}
        clusterColors={["#b673ff", "#ec4b9a", "#3a1a63"]}
        cardBg="rgba(255,255,255,0.04)"
        textColor="#fff"
        mutedColor="rgba(255,255,255,0.5)"
        accent="#c9a3ff"
        editing={editing}
      />
    ),
  };

  return (
    <div className="relative bg-[#09070d] pb-2 text-white">
      <div className="absolute -left-16 top-10 h-44 w-44 rounded-full bg-[#722ee8]/35 blur-3xl" />
      <div className="absolute right-0 top-40 h-36 w-36 rounded-full bg-[#b673ff]/20 blur-3xl" />
      <div className="relative">
        <PhoneHeader
          mutedColor="rgba(255,255,255,0.7)"
          ink="#ffffff"
          brandInitial={brandName.charAt(0).toUpperCase()}
          defaultLogoText={brandName}
          editing={editing}
        />
        <HeroSlideshow
          images={editing?.slideshowImages ?? HERO_SLIDESHOW_IMAGES}
          editing={editing}
        />

        <div className="@3xl:mx-auto @3xl:max-w-[1240px]">
          <div data-hero className="px-4 pt-6 @3xl:px-8 @3xl:pt-14">
            <ThemeText
              editing={editing}
              field="hero1"
              defaultValue="Welcome to"
              as="p"
              className="text-[11px] @3xl:text-[13px] font-semibold uppercase tracking-[0.25em] text-[#c9a3ff]"
            />
            <ThemeText
              editing={editing}
              field="hero2"
              defaultValue={brandName}
              as="h2"
              className="mt-1 font-display text-[38px] @3xl:text-[65px] uppercase leading-[0.85] tracking-[-0.03em]"
            />
            <ThemeText
              editing={editing}
              field="hero3"
              defaultValue="Street culture. No filter."
              as="p"
              className="mt-2 text-[13px] @3xl:text-[18px] font-medium uppercase tracking-[0.08em] text-white/60"
            />
          </div>

          <LayoutBlocks
            editing={editing}
            blocks={blocks}
            storeId={storeId}
            bg={themeBackground("motion")}
            brandName={brandName}
          />
        </div>
      </div>
    </div>
  );
}

function ImmersiveBannerFull({
  editing,
  storeId,
  brandName,
}: {
  editing?: ThemeEditingProps;
  storeId: string | null;
  brandName: string;
}) {
  const hidden = editing?.hiddenBlocks ?? [];
  const text = editing?.text ?? {};

  const blocks: Partial<Record<ArrangeableBlockId, ReactNode>> = {
    stats: !hidden.includes("stats") && (
      <StatsRow
        clusterColors={["#c2aa8c", "#8b735b", "#e5d9c4"]}
        followersLabel={text.statsFollowersText ?? "shop here"}
        storeId={storeId}
        cardBg="#f6f2e9"
        mutedColor="rgba(41,34,25,0.55)"
        editing={editing}
      />
    ),
    collections: (
      <CollectionsGrid
        textColor="#292219"
        mutedColor="rgba(41,34,25,0.5)"
        tileBg="rgba(166,124,82,0.08)"
        // Deeper than the theme's headline tan (#a67c52). This value renders
        // as text here — the "View all" link and the active tab — and the
        // lighter tan sat at 3.3:1 on this cream ground. Matches what the
        // promo and footer blocks below already use. The tile tint above,
        // being a fill, keeps the original.
        accent="#7a6450"
        editing={editing}
        storeId={storeId}
        fallbackItems={[
          { icon: <Sparkles size={18} />, label: "Home", count: 16 },
          { icon: <Heart size={18} />, label: "Clothing", count: 24 },
          { icon: <Stars size={18} />, label: "Bags", count: 12 },
          { icon: <Check size={18} />, label: "Lifestyle", count: 20 },
        ]}
        fallbackProducts={[
          { icon: <Sparkles size={18} />, name: "Linen Throw", price: 22000 },
          { icon: <Heart size={18} />, name: "Clay Vase", price: 15500 },
          { icon: <Stars size={18} />, name: "Wool Slippers", price: 12000 },
          { icon: <Check size={18} />, name: "Oat Candle", price: 8500 },
        ]}
      />
    ),
    promo: !hidden.includes("promo") && (
      <PromoBanner
        eyebrow={text.promoEyebrow ?? DROP_EYEBROW}
        storeId={storeId}
        cta="Explore"
        accent="#7a6450"
        cardBg="rgba(166,124,82,0.08)"
        textColor="#292219"
        editing={editing}
      />
    ),
    footer: !hidden.includes("footer") && (
      <FooterTeaser
        label={text.footerLabel ?? "Updates from terra"}
        storeId={storeId}
        clusterColors={["#c2aa8c", "#8b735b", "#e5d9c4"]}
        cardBg="rgba(166,124,82,0.08)"
        textColor="#292219"
        mutedColor="rgba(41,34,25,0.5)"
        accent="#7a6450"
        editing={editing}
      />
    ),
  };

  return (
    <div className="relative bg-[#f6f2e9] pb-2 text-[#292219]">
      <div className="absolute inset-x-0 top-0 h-52 bg-[radial-gradient(circle_at_80%_10%,rgba(255,255,255,0.9),transparent_28%),linear-gradient(125deg,#c2aa8c_0%,#f1e8dc_48%,#b3a284_100%)]" />
      <div className="relative">
        <PhoneHeader
          mutedColor="rgba(41,34,25,0.6)"
          brandInitial={brandName.charAt(0).toUpperCase()}
          defaultLogoText={brandName}
          ink="#292219"
          editing={editing}
        />
        <HeroSlideshow
          images={editing?.slideshowImages ?? HERO_SLIDESHOW_IMAGES}
          ink="#292219"
          editing={editing}
        />

        <div className="@3xl:mx-auto @3xl:max-w-[1240px]">
          <div data-hero className="px-4 pt-4 @3xl:px-8 @3xl:pt-14 text-center">
            <ThemeText
              editing={editing}
              field="hero1"
              defaultValue="Essentials for a calm life"
              as="p"
              className="text-[11px] @3xl:text-[13px] font-semibold uppercase tracking-[0.25em] text-[#695947]"
            />
            <ThemeText
              editing={editing}
              field="hero2"
              defaultValue={brandName}
              as="h2"
              className="mt-1 font-serif text-[46px] @3xl:text-[78px] leading-none tracking-[-0.04em]"
            />
            <div className="mx-auto mt-2.5 h-px w-16 bg-[#a48a68]" />
            <ThemeText
              editing={editing}
              field="hero3"
              defaultValue="Made to last, made for every day."
              as="p"
              className="mx-auto mt-2.5 max-w-[240px] @3xl:max-w-[560px] text-[13px] @3xl:text-[18px] leading-4 @3xl:leading-7 text-[#655747]"
            />
          </div>

          <LayoutBlocks
            editing={editing}
            blocks={blocks}
            storeId={storeId}
            bg={themeBackground("banner")}
            brandName={brandName}
          />
        </div>
      </div>
    </div>
  );
}

function GalleryEditFull({
  editing,
  storeId,
  brandName,
}: {
  editing?: ThemeEditingProps;
  storeId: string | null;
  brandName: string;
}) {
  const hidden = editing?.hiddenBlocks ?? [];
  const text = editing?.text ?? {};

  const blocks: Partial<Record<ArrangeableBlockId, ReactNode>> = {
    stats: !hidden.includes("stats") && (
      <StatsRow
        clusterColors={["#c9a227", "#6b5a1f", "#e9d98f"]}
        followersLabel={text.statsFollowersText ?? "in the atelier"}
        storeId={storeId}
        cardBg="#0c0b0a"
        mutedColor="rgba(243,237,226,0.55)"
        editing={editing}
      />
    ),
    collections: (
      <CollectionsGrid
        textColor="#f3ede2"
        mutedColor="rgba(243,237,226,0.5)"
        tileBg="rgba(201,162,39,0.06)"
        accent="#c9a227"
        editing={editing}
        storeId={storeId}
        fallbackItems={[
          { icon: <Crown size={18} />, label: "Outerwear", count: 9 },
          { icon: <Gem size={18} />, label: "Tailoring", count: 14 },
          { icon: <BadgeCheck size={18} />, label: "Accessories", count: 11 },
          { icon: <Sparkles size={18} />, label: "Objects", count: 7 },
        ]}
        fallbackProducts={[
          { icon: <Crown size={18} />, name: "Tailored Coat", price: 185000 },
          { icon: <Gem size={18} />, name: "Silk Scarf", price: 42000 },
          { icon: <BadgeCheck size={18} />, name: "Leather Belt", price: 38000 },
          { icon: <Sparkles size={18} />, name: "Wool Trousers", price: 96000 },
        ]}
      />
    ),
    promo: !hidden.includes("promo") && (
      <PromoBanner
        eyebrow={text.promoEyebrow ?? DROP_EYEBROW}
        storeId={storeId}
        cta="View the edit"
        accent="#c9a227"
        accentTextColor="#0c0b0a"
        cardBg="rgba(201,162,39,0.08)"
        textColor="#f3ede2"
        editing={editing}
      />
    ),
    footer: !hidden.includes("footer") && (
      <FooterTeaser
        label={text.footerLabel ?? "From the atelier"}
        storeId={storeId}
        clusterColors={["#c9a227", "#6b5a1f", "#e9d98f"]}
        cardBg="rgba(201,162,39,0.06)"
        textColor="#f3ede2"
        mutedColor="rgba(243,237,226,0.5)"
        accent="#c9a227"
        editing={editing}
      />
    ),
  };

  return (
    <div className="relative bg-[#0c0b0a] pb-2 text-[#f3ede2]">
      <div className="absolute inset-x-0 top-0 h-64 bg-[radial-gradient(circle_at_75%_0%,rgba(201,162,39,0.16),transparent_45%)]" />
      <div className="relative">
        <PhoneHeader
          mutedColor="rgba(243,237,226,0.55)"
          ink="#f3ede2"
          brandInitial={brandName.charAt(0).toUpperCase()}
          defaultLogoText={brandName}
          editing={editing}
        />
        <HeroSlideshow
          images={editing?.slideshowImages ?? HERO_SLIDESHOW_IMAGES}
          editing={editing}
        />

        <div className="@3xl:mx-auto @3xl:max-w-[1240px]">
          <div data-hero className="px-4 pt-6 @3xl:px-8 @3xl:pt-14 text-center">
            <ThemeText
              editing={editing}
              field="hero1"
              defaultValue="Autumn selects, in full"
              as="p"
              className="text-[11px] @3xl:text-[13px] font-semibold uppercase tracking-[0.3em] text-[#c9a227]"
            />
            <ThemeText
              editing={editing}
              field="hero2"
              defaultValue={brandName}
              as="h2"
              className="mt-2 font-serif text-[36px] @3xl:text-[61px] italic leading-none tracking-[-0.02em]"
            />
            <div className="mx-auto mt-3 h-px w-12 bg-[#c9a227]/60" />
            <ThemeText
              editing={editing}
              field="hero3"
              defaultValue="Fewer pieces. Finer edit."
              as="p"
              className="mx-auto mt-3 max-w-[230px] @3xl:max-w-[560px] text-[13px] @3xl:text-[18px] leading-4 @3xl:leading-7 text-[#c9bea6]"
            />
          </div>

          <LayoutBlocks
            editing={editing}
            blocks={blocks}
            storeId={storeId}
            bg={themeBackground("atelier")}
            brandName={brandName}
          />
        </div>
      </div>
    </div>
  );
}

function NeonTerminalFull({
  editing,
  storeId,
  brandName,
}: {
  editing?: ThemeEditingProps;
  storeId: string | null;
  brandName: string;
}) {
  const hidden = editing?.hiddenBlocks ?? [];
  const text = editing?.text ?? {};

  const blocks: Partial<Record<ArrangeableBlockId, ReactNode>> = {
    stats: !hidden.includes("stats") && (
      <StatsRow
        clusterColors={["#2dd4ff", "#0a5a6e", "#9be9f7"]}
        followersLabel={text.statsFollowersText ?? "nodes connected"}
        storeId={storeId}
        cardBg="#05070a"
        mutedColor="rgba(234,252,255,0.55)"
        editing={editing}
      />
    ),
    collections: (
      <CollectionsGrid
        textColor="#eafcff"
        mutedColor="rgba(234,252,255,0.5)"
        tileBg="rgba(45,212,255,0.06)"
        accent="#2dd4ff"
        editing={editing}
        storeId={storeId}
        fallbackItems={[
          { icon: <Cpu size={18} />, label: "Techwear", count: 20 },
          { icon: <Zap size={18} />, label: "Utility", count: 18 },
          { icon: <Hexagon size={18} />, label: "Accessories", count: 22 },
          { icon: <ShieldCheck size={18} />, label: "Gadgets", count: 14 },
        ]}
        fallbackProducts={[
          { icon: <Cpu size={18} />, name: "Utility Vest", price: 54000 },
          { icon: <Zap size={18} />, name: "Circuit Cap", price: 16000 },
          { icon: <Hexagon size={18} />, name: "Node Backpack", price: 68000 },
          { icon: <ShieldCheck size={18} />, name: "HUD Glasses", price: 24500 },
        ]}
      />
    ),
    promo: !hidden.includes("promo") && (
      <PromoBanner
        eyebrow={text.promoEyebrow ?? DROP_EYEBROW}
        storeId={storeId}
        cta="Explore now"
        accent="#2dd4ff"
        accentTextColor="#05070a"
        cardBg="rgba(45,212,255,0.08)"
        textColor="#eafcff"
        editing={editing}
      />
    ),
    footer: !hidden.includes("footer") && (
      <FooterTeaser
        label={text.footerLabel ?? "Live activity"}
        storeId={storeId}
        clusterColors={["#2dd4ff", "#0a5a6e", "#9be9f7"]}
        cardBg="rgba(45,212,255,0.06)"
        textColor="#eafcff"
        mutedColor="rgba(234,252,255,0.5)"
        accent="#2dd4ff"
        editing={editing}
      />
    ),
  };

  return (
    <div className="relative bg-[#05070a] pb-2 text-[#eafcff]">
      <div className="absolute right-6 top-6 h-8 w-8 border-r-2 border-t-2 border-[#2dd4ff]/50" />
      <div className="absolute left-6 top-6 h-8 w-8 border-l-2 border-t-2 border-[#2dd4ff]/50" />
      <div className="relative">
        <PhoneHeader
          mutedColor="rgba(234,252,255,0.6)"
          ink="#eafcff"
          brandInitial={brandName.charAt(0).toUpperCase()}
          defaultLogoText={brandName}
          editing={editing}
        />
        <HeroSlideshow
          images={editing?.slideshowImages ?? HERO_SLIDESHOW_IMAGES}
          editing={editing}
        />

        <div className="@3xl:mx-auto @3xl:max-w-[1240px]">
          <div data-hero className="px-4 pt-6 @3xl:px-8 @3xl:pt-14 text-center">
            <p className="flex items-center justify-center gap-1.5 text-[11px] @3xl:text-[13px] font-semibold uppercase tracking-[0.25em] text-[#2dd4ff]">
              <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[#2dd4ff]" />
              <ThemeText editing={editing} field="hero1" defaultValue="System online" as="span" />
            </p>
            <ThemeText
              editing={editing}
              field="hero2"
              defaultValue={brandName}
              as="h2"
              className="mt-2 font-display text-[40px] @3xl:text-[68px] uppercase leading-[0.85] tracking-[-0.02em]"
              style={{ textShadow: "0 0 18px rgba(45,212,255,0.5)" }}
            />
            <ThemeText
              editing={editing}
              field="hero3"
              defaultValue="Style, compiled."
              as="p"
              className="mx-auto mt-2.5 max-w-[230px] @3xl:max-w-[560px] text-[13px] @3xl:text-[18px] leading-4 @3xl:leading-7 text-[#8fd9e8]"
            />
          </div>

          <LayoutBlocks
            editing={editing}
            blocks={blocks}
            storeId={storeId}
            bg={themeBackground("circuit")}
            brandName={brandName}
          />
        </div>
      </div>
    </div>
  );
}

function VerdantNoirFull({
  editing,
  storeId,
  brandName,
}: {
  editing?: ThemeEditingProps;
  storeId: string | null;
  brandName: string;
}) {
  const hidden = editing?.hiddenBlocks ?? [];
  const text = editing?.text ?? {};

  const blocks: Partial<Record<ArrangeableBlockId, ReactNode>> = {
    stats: !hidden.includes("stats") && (
      <StatsRow
        clusterColors={["#3fae63", "#1d5c34", "#153c22"]}
        followersLabel={text.statsFollowersText ?? "growing this store"}
        storeId={storeId}
        cardBg="#0a0f0b"
        mutedColor="rgba(232,242,235,0.55)"
        editing={editing}
      />
    ),
    collections: (
      <CollectionsGrid
        textColor="#eaf2ec"
        mutedColor="rgba(234,242,236,0.5)"
        tileBg="rgba(63,174,99,0.07)"
        accent="#3fae63"
        editing={editing}
        storeId={storeId}
        fallbackItems={[
          { icon: <Leaf size={18} />, label: "New Growth", count: 14 },
          { icon: <ShieldCheck size={18} />, label: "Outerwear", count: 19 },
          { icon: <Heart size={18} />, label: "Essentials", count: 26 },
          { icon: <Sparkles size={18} />, label: "Accessories", count: 11 },
        ]}
        fallbackProducts={[
          { icon: <Leaf size={18} />, name: "Moss Jacket", price: 58000 },
          { icon: <ShieldCheck size={18} />, name: "Field Vest", price: 41000 },
          { icon: <Heart size={18} />, name: "Fern Tee", price: 16500 },
          { icon: <Sparkles size={18} />, name: "Grove Cap", price: 9500 },
        ]}
      />
    ),
    promo: !hidden.includes("promo") && (
      <PromoBanner
        eyebrow={text.promoEyebrow ?? DROP_EYEBROW}
        storeId={storeId}
        cta="Explore"
        accent="#3fae63"
        cardBg="rgba(63,174,99,0.08)"
        textColor="#eaf2ec"
        editing={editing}
      />
    ),
    footer: !hidden.includes("footer") && (
      <FooterTeaser
        label={text.footerLabel ?? "From the grove"}
        storeId={storeId}
        clusterColors={["#3fae63", "#1d5c34", "#153c22"]}
        cardBg="rgba(63,174,99,0.07)"
        textColor="#eaf2ec"
        mutedColor="rgba(234,242,236,0.5)"
        accent="#3fae63"
        editing={editing}
      />
    ),
  };

  return (
    <div className="relative bg-[#0a0f0b] pb-2 text-[#eaf2ec]">
      <div className="absolute inset-x-0 top-0 h-64 bg-[radial-gradient(circle_at_20%_0%,rgba(63,174,99,0.16),transparent_45%)]" />
      <div className="relative">
        <PhoneHeader
          mutedColor="rgba(234,242,236,0.6)"
          ink="#eaf2ec"
          brandInitial={brandName.charAt(0).toUpperCase()}
          defaultLogoText={brandName}
          editing={editing}
        />
        <HeroSlideshow
          images={editing?.slideshowImages ?? HERO_SLIDESHOW_IMAGES}
          editing={editing}
        />

        <div className="@3xl:mx-auto @3xl:max-w-[1240px]">
          <div data-hero className="px-4 pt-6 @3xl:px-8 @3xl:pt-14">
            <ThemeText
              editing={editing}
              field="hero1"
              defaultValue="Grown, not manufactured"
              as="p"
              className="text-[11px] @3xl:text-[13px] font-semibold uppercase tracking-[0.25em] text-[#7fcf9a]"
            />
            <ThemeText
              editing={editing}
              field="hero2"
              defaultValue={brandName}
              as="h2"
              className="mt-1 font-serif text-[38px] @3xl:text-[65px] leading-[0.9] tracking-[-0.03em]"
            />
            <ThemeText
              editing={editing}
              field="hero3"
              defaultValue="Quiet colour for slow living."
              as="p"
              className="mt-2 text-[13px] @3xl:text-[18px] leading-4 @3xl:leading-7 text-[#c3d6ca]"
            />
          </div>

          <LayoutBlocks
            editing={editing}
            blocks={blocks}
            storeId={storeId}
            bg={themeBackground("verdant")}
            brandName={brandName}
          />
        </div>
      </div>
    </div>
  );
}

function MonochromeFull({
  editing,
  storeId,
  brandName,
}: {
  editing?: ThemeEditingProps;
  storeId: string | null;
  brandName: string;
}) {
  const hidden = editing?.hiddenBlocks ?? [];
  const text = editing?.text ?? {};

  const blocks: Partial<Record<ArrangeableBlockId, ReactNode>> = {
    stats: !hidden.includes("stats") && (
      <StatsRow
        clusterColors={["#111111", "#4a4a4a", "#c9c9c9"]}
        followersLabel={text.statsFollowersText ?? "shop the edit"}
        storeId={storeId}
        cardBg="#fafafa"
        mutedColor="rgba(17,17,17,0.55)"
        editing={editing}
      />
    ),
    collections: (
      <CollectionsGrid
        textColor="#111111"
        mutedColor="rgba(17,17,17,0.5)"
        tileBg="rgba(17,17,17,0.05)"
        accent="#111111"
        editing={editing}
        storeId={storeId}
        fallbackItems={[
          { icon: <Layers size={18} />, label: "Basics", count: 24 },
          { icon: <Check size={18} />, label: "Tailored", count: 15 },
          { icon: <Hexagon size={18} />, label: "Structure", count: 9 },
          { icon: <ShieldCheck size={18} />, label: "Outerwear", count: 12 },
        ]}
        fallbackProducts={[
          { icon: <Layers size={18} />, name: "Grid Tee", price: 15000 },
          { icon: <Check size={18} />, name: "Tailored Trouser", price: 47000 },
          { icon: <Hexagon size={18} />, name: "Structured Bag", price: 39000 },
          { icon: <ShieldCheck size={18} />, name: "Panel Coat", price: 89000 },
        ]}
      />
    ),
    promo: !hidden.includes("promo") && (
      <PromoBanner
        eyebrow={text.promoEyebrow ?? DROP_EYEBROW}
        storeId={storeId}
        cta="Shop now"
        accent="#111111"
        cardBg="rgba(17,17,17,0.04)"
        textColor="#111111"
        editing={editing}
      />
    ),
    footer: !hidden.includes("footer") && (
      <FooterTeaser
        label={text.footerLabel ?? "Worn by the community"}
        storeId={storeId}
        clusterColors={["#111111", "#4a4a4a", "#c9c9c9"]}
        cardBg="rgba(17,17,17,0.05)"
        textColor="#111111"
        mutedColor="rgba(17,17,17,0.5)"
        accent="#111111"
        editing={editing}
      />
    ),
  };

  return (
    <div className="relative bg-[#fafafa] pb-2 text-[#111111]">
      <div className="absolute inset-x-0 top-0 h-52 bg-[linear-gradient(135deg,#ffffff_0%,#e8e8e8_100%)]" />
      <div className="relative">
        <PhoneHeader
          mutedColor="rgba(17,17,17,0.6)"
          brandInitial={brandName.charAt(0).toUpperCase()}
          defaultLogoText={brandName}
          ink="#111111"
          editing={editing}
        />
        <HeroSlideshow
          images={editing?.slideshowImages ?? HERO_SLIDESHOW_IMAGES}
          ink="#111111"
          editing={editing}
        />

        <div className="@3xl:mx-auto @3xl:max-w-[1240px]">
          <div data-hero className="px-4 pt-6 @3xl:px-8 @3xl:pt-14 text-center">
            <ThemeText
              editing={editing}
              field="hero1"
              defaultValue="No colour to distract you"
              as="p"
              className="text-[11px] @3xl:text-[13px] font-semibold uppercase tracking-[0.25em] text-[#5a5a5a]"
            />
            <ThemeText
              editing={editing}
              field="hero2"
              defaultValue={brandName}
              as="h2"
              className="mt-1 font-display text-[34px] @3xl:text-[58px] uppercase leading-[0.9] tracking-[-0.02em]"
            />
            <div className="mx-auto mt-2.5 h-px w-14 bg-[#111111]" />
            <ThemeText
              editing={editing}
              field="hero3"
              defaultValue="Two colours. Every shape."
              as="p"
              className="mx-auto mt-2.5 max-w-[230px] @3xl:max-w-[560px] text-[13px] @3xl:text-[18px] leading-4 @3xl:leading-7 text-[#5a5a5a]"
            />
          </div>

          <LayoutBlocks
            editing={editing}
            blocks={blocks}
            storeId={storeId}
            bg={themeBackground("monochrome")}
            brandName={brandName}
          />
        </div>
      </div>
    </div>
  );
}

function GildedFull({
  editing,
  storeId,
  brandName,
}: {
  editing?: ThemeEditingProps;
  storeId: string | null;
  brandName: string;
}) {
  const hidden = editing?.hiddenBlocks ?? [];
  const text = editing?.text ?? {};

  const blocks: Partial<Record<ArrangeableBlockId, ReactNode>> = {
    stats: !hidden.includes("stats") && (
      <StatsRow
        clusterColors={["#d4af37", "#8a6d1f", "#f3e2a6"]}
        followersLabel={text.statsFollowersText ?? "in the house"}
        storeId={storeId}
        cardBg="#0d0904"
        mutedColor="rgba(243,236,220,0.55)"
        editing={editing}
      />
    ),
    collections: (
      <CollectionsGrid
        textColor="#f3ecdc"
        mutedColor="rgba(243,236,220,0.5)"
        tileBg="rgba(212,175,55,0.07)"
        accent="#d4af37"
        editing={editing}
        storeId={storeId}
        fallbackItems={[
          { icon: <Crown size={18} />, label: "Outerwear", count: 8 },
          { icon: <Gem size={18} />, label: "Jewellery", count: 16 },
          { icon: <BadgeCheck size={18} />, label: "Signature", count: 10 },
          { icon: <Sparkles size={18} />, label: "Evening", count: 13 },
        ]}
        fallbackProducts={[
          { icon: <Crown size={18} />, name: "Regal Coat", price: 220000 },
          { icon: <Gem size={18} />, name: "Gold Cuff", price: 65000 },
          { icon: <BadgeCheck size={18} />, name: "Signature Belt", price: 48000 },
          { icon: <Sparkles size={18} />, name: "Evening Gown", price: 310000 },
        ]}
      />
    ),
    promo: !hidden.includes("promo") && (
      <PromoBanner
        eyebrow={text.promoEyebrow ?? DROP_EYEBROW}
        storeId={storeId}
        cta="Enter"
        accent="#d4af37"
        cardBg="rgba(212,175,55,0.08)"
        textColor="#f3ecdc"
        editing={editing}
      />
    ),
    footer: !hidden.includes("footer") && (
      <FooterTeaser
        label={text.footerLabel ?? "From the house"}
        storeId={storeId}
        clusterColors={["#d4af37", "#8a6d1f", "#f3e2a6"]}
        cardBg="rgba(212,175,55,0.07)"
        textColor="#f3ecdc"
        mutedColor="rgba(243,236,220,0.5)"
        accent="#d4af37"
        editing={editing}
      />
    ),
  };

  return (
    <div className="relative bg-[#0d0904] pb-2 text-[#f3ecdc]">
      <div className="absolute inset-x-0 top-0 h-64 bg-[radial-gradient(circle_at_80%_0%,rgba(212,175,55,0.2),transparent_45%)]" />
      <div className="relative">
        <PhoneHeader
          mutedColor="rgba(243,236,220,0.55)"
          ink="#f3ecdc"
          brandInitial={brandName.charAt(0).toUpperCase()}
          defaultLogoText={brandName}
          editing={editing}
        />
        <HeroSlideshow
          images={editing?.slideshowImages ?? HERO_SLIDESHOW_IMAGES}
          editing={editing}
        />

        <div className="@3xl:mx-auto @3xl:max-w-[1240px]">
          <div data-hero className="px-4 pt-6 @3xl:px-8 @3xl:pt-14 text-center">
            <ThemeText
              editing={editing}
              field="hero1"
              defaultValue="Opulence, quietly worn"
              as="p"
              className="text-[11px] @3xl:text-[13px] font-semibold uppercase tracking-[0.3em] text-[#d4af37]"
            />
            <ThemeText
              editing={editing}
              field="hero2"
              defaultValue={brandName}
              as="h2"
              className="mt-2 font-serif text-[36px] @3xl:text-[61px] leading-none tracking-[-0.02em]"
            />
            <div className="mx-auto mt-3 h-px w-12 bg-[#d4af37]/60" />
            <ThemeText
              editing={editing}
              field="hero3"
              defaultValue="Gold is a finish, not a shortcut."
              as="p"
              className="mx-auto mt-3 max-w-[230px] @3xl:max-w-[560px] text-[13px] @3xl:text-[18px] leading-4 @3xl:leading-7 text-[#d8cbaa]"
            />
          </div>

          <LayoutBlocks
            editing={editing}
            blocks={blocks}
            storeId={storeId}
            bg={themeBackground("gilded")}
            brandName={brandName}
          />
        </div>
      </div>
    </div>
  );
}

function ObsidianFull({
  editing,
  storeId,
  brandName,
}: {
  editing?: ThemeEditingProps;
  storeId: string | null;
  brandName: string;
}) {
  const hidden = editing?.hiddenBlocks ?? [];
  const text = editing?.text ?? {};

  const blocks: Partial<Record<ArrangeableBlockId, ReactNode>> = {
    stats: !hidden.includes("stats") && (
      <StatsRow
        clusterColors={["#3a3a3a", "#1a1a1a", "#5c5c5c"]}
        followersLabel={text.statsFollowersText ?? "watching this space"}
        storeId={storeId}
        cardBg="#030303"
        mutedColor="rgba(230,230,230,0.5)"
        editing={editing}
      />
    ),
    collections: (
      <CollectionsGrid
        textColor="#e6e6e6"
        mutedColor="rgba(230,230,230,0.45)"
        tileBg="rgba(255,255,255,0.03)"
        accent="#6b6b6b"
        editing={editing}
        storeId={storeId}
        fallbackItems={[
          { icon: <Moon size={18} />, label: "Night", count: 11 },
          { icon: <Hexagon size={18} />, label: "Form", count: 9 },
          { icon: <ShieldCheck size={18} />, label: "Armour", count: 13 },
          { icon: <Flame size={18} />, label: "Limited", count: 6 },
        ]}
        fallbackProducts={[
          { icon: <Moon size={18} />, name: "Void Jacket", price: 76000 },
          { icon: <Hexagon size={18} />, name: "Form Tee", price: 19000 },
          { icon: <ShieldCheck size={18} />, name: "Armour Vest", price: 58000 },
          { icon: <Flame size={18} />, name: "Limited Boot", price: 92000 },
        ]}
      />
    ),
    promo: !hidden.includes("promo") && (
      <PromoBanner
        eyebrow={text.promoEyebrow ?? DROP_EYEBROW}
        storeId={storeId}
        cta="See it"
        accent="#6b6b6b"
        cardBg="rgba(255,255,255,0.04)"
        textColor="#e6e6e6"
        editing={editing}
      />
    ),
    footer: !hidden.includes("footer") && (
      <FooterTeaser
        label={text.footerLabel ?? "Still here"}
        storeId={storeId}
        clusterColors={["#3a3a3a", "#1a1a1a", "#5c5c5c"]}
        cardBg="rgba(255,255,255,0.03)"
        textColor="#e6e6e6"
        mutedColor="rgba(230,230,230,0.45)"
        accent="#6b6b6b"
        editing={editing}
      />
    ),
  };

  return (
    <div className="relative bg-[#030303] pb-2 text-[#e6e6e6]">
      <div className="absolute inset-x-0 top-0 h-56 bg-[radial-gradient(circle_at_50%_0%,rgba(255,255,255,0.05),transparent_55%)]" />
      <div className="relative">
        <PhoneHeader
          mutedColor="rgba(230,230,230,0.55)"
          ink="#e6e6e6"
          brandInitial={brandName.charAt(0).toUpperCase()}
          defaultLogoText={brandName}
          editing={editing}
        />
        <HeroSlideshow
          images={editing?.slideshowImages ?? HERO_SLIDESHOW_IMAGES}
          editing={editing}
        />

        <div className="@3xl:mx-auto @3xl:max-w-[1240px]">
          <div data-hero className="px-4 pt-6 @3xl:px-8 @3xl:pt-14">
            <ThemeText
              editing={editing}
              field="hero1"
              defaultValue="Nothing extra"
              as="p"
              className="text-[11px] @3xl:text-[13px] font-semibold uppercase tracking-[0.3em] text-[#7a7a7a]"
            />
            <ThemeText
              editing={editing}
              field="hero2"
              defaultValue={brandName}
              as="h2"
              className="mt-1 font-display text-[40px] @3xl:text-[68px] uppercase leading-[0.85] tracking-[-0.03em]"
            />
            <ThemeText
              editing={editing}
              field="hero3"
              defaultValue="One colour. Every silhouette."
              as="p"
              className="mt-2 text-[13px] @3xl:text-[18px] uppercase tracking-[0.08em] text-[#8a8a8a]"
            />
          </div>

          <LayoutBlocks
            editing={editing}
            blocks={blocks}
            storeId={storeId}
            bg={themeBackground("obsidian")}
            brandName={brandName}
          />
        </div>
      </div>
    </div>
  );
}

export function FullPreview({
  themeId,
  editing,
  storeId,
  brandName,
}: {
  themeId: ThemeId;
  editing?: ThemeEditingProps;
  storeId: string | null;
  brandName: string;
}) {
  switch (themeId) {
    case "motion":
      return <MotionGridFull editing={editing} storeId={storeId} brandName={brandName} />;
    case "banner":
      return <ImmersiveBannerFull editing={editing} storeId={storeId} brandName={brandName} />;
    case "atelier":
      return <GalleryEditFull editing={editing} storeId={storeId} brandName={brandName} />;
    case "circuit":
      return <NeonTerminalFull editing={editing} storeId={storeId} brandName={brandName} />;
    case "verdant":
      return <VerdantNoirFull editing={editing} storeId={storeId} brandName={brandName} />;
    case "monochrome":
      return <MonochromeFull editing={editing} storeId={storeId} brandName={brandName} />;
    case "gilded":
      return <GildedFull editing={editing} storeId={storeId} brandName={brandName} />;
    case "obsidian":
      return <ObsidianFull editing={editing} storeId={storeId} brandName={brandName} />;
    default:
      // Every spec-driven theme lands here, and so does anything unknown.
      // The unknown case is not hypothetical despite ThemeId being a closed
      // union: useStoreTheme casts whatever slug the database returns, so a
      // store_themes row with no theme behind it arrives as a ThemeId that
      // matches nothing. Falling out of the switch returned undefined, which
      // React throws on — a white screen on a public storefront instead of a
      // storefront in the wrong theme. specForTheme falls back to a real
      // spec, so there is always something to render.
      return (
        <ThemeSpecFull
          spec={specForTheme(themeId)}
          editing={editing}
          storeId={storeId}
          brandName={brandName}
        />
      );
  }
}

// Renders a store's actual chosen theme, with its saved customizations, as
// plain non-editable content — this is what makes an already-designed
// storefront show up on /profile/$username and /store-profile/$storeUsername
// instead of those pages falling back to a generic product grid. Every write
// handler below is a no-op: edit affordances (inputs, remove buttons, the
// font picker, drag-to-crop) only render when `isEditing` is true, so none
// of them can ever actually fire here — no need for real mutate/undo/save
// wiring on a page that can't edit.
export function PublicStorefront({
  storeId,
  paintChrome = false,
  preview = false,
  initialTab = "shop",
  initialFolder,
}: {
  storeId: string;
  /** Messages' folder to open on, with initialTab "messages". */
  initialFolder?: "all" | "unread" | "offers" | "orders";
  /** The tab it opens on: a link can open Messages straight away (the
   *  order page's "Message the seller" on a store's own address). */
  initialTab?: StorefrontTab;
  /** The seller's own preview (Home tab): its bottom bar adds Back and Open
   *  website. The public website leaves this off. */
  preview?: boolean;
  /** Pour the theme's background into the phone's top strip while shown.
   *  For a storefront that owns the screen (Home's preview, the website's
   *  sheet), not one embedded in a page that has its own top. */
  paintChrome?: boolean;
}) {
  const { themeId, loading: themeLoading } = useStoreTheme(storeId);
  // The storefront (Shop) is what a visitor lands on; Home, the store's
  // content feed, is one tap away.
  const [picked, setTab] = useState<StorefrontTab>(initialTab);
  // Product and collection pages open over the shop (see StorefrontPagesContext).
  const pageClosers = useRef(new Set<() => void>());
  const [openPages, setOpenPages] = useState(0);
  const pagesValue = useMemo(
    () => ({
      register: (close: () => void) => {
        pageClosers.current.add(close);
        setOpenPages(pageClosers.current.size);
        return () => {
          pageClosers.current.delete(close);
          setOpenPages(pageClosers.current.size);
        };
      },
    }),
    [],
  );
  // A chat opened from the Messages tab has its own composer at the bottom.
  const [threadOpen, setThreadOpen] = useState(false);
  // The sign-in ask after a signed-out buyer sends the seller something.
  const [signInAsk, setSignInAsk] = useState<"enquiry" | "offer" | "chat" | null>(null);
  const askedInChat = useRef(false);
  const [searchQuery, setSearchQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  // On /shop/<handle> the store row came with the page (StorefrontDataContext);
  // the seller's Home preview has no seed and fetches it below.
  const seed = useStorefrontSeed(storeId)?.store ?? null;
  const [feedEnabled, setFeedEnabled] = useState(seed ? (seed.feed_enabled ?? true) : false);
  const [messagesEnabled, setMessagesEnabled] = useState(seed?.messages_enabled ?? true);
  // Opened on Messages by an order's own page: someone who has paid can always
  // reach the seller, even one who takes no messages from browsers.
  const messagesShown = messagesEnabled || initialTab === "messages";
  const tab: StorefrontTab =
    (picked === "home" && !feedEnabled) || (picked === "messages" && !messagesShown)
      ? "shop"
      : picked;
  // Back from Feed or Messages returns to the tab the store opened on, not out
  // of the store. The seller's own preview has a Back button instead.
  useOverlayHistory(!preview && tab !== "shop" && tab !== initialTab, () => setTab(initialTab));
  usePaintChrome(
    !paintChrome || themeLoading
      ? null
      : tab === "messages"
        ? null // Messages paints in the app's chat colours, like /messages.
        : tab === "home"
          ? "#000000"
          : (THEMES.find((t) => t.id === themeId)?.background ?? specForTheme(themeId).bg),
  );
  // For this store's checkout, which wears the same colour.
  useEffect(() => {
    if (!themeLoading && !preview) rememberGround(storeId, groundOfTheme(themeId));
  }, [themeLoading, preview, storeId, themeId]);
  const { saved, loading: savedLoading } = useThemeCustomization(themeId, storeId);
  // The real name the seller picked at onboarding (stores.brand_name) is the
  // default brand text/logo everywhere below — never each theme's own
  // fictional demo brand (District 17, terra, ...). Still just a default: a
  // seller who's typed their own headline or logo text keeps that (see
  // state.text/logoMode below), same as any other field.
  const [brandName, setBrandName] = useState<string | null>(seed ? seed.brand_name : null);
  const [ownerId, setOwnerId] = useState<string | null>(seed?.owner_id ?? null);
  // The one store picture (stores.logo_url), shared by the profile, the
  // dashboard and the theme editor; the theme's own logo is only a fallback.
  const [storeLogo, setStoreLogo] = useState<string | null>(seed?.logo_url ?? null);
  useEffect(() => {
    if (seed) return;
    let cancelled = false;
    setBrandName(null);
    supabase
      .from("stores")
      .select("brand_name, owner_id, logo_url, feed_enabled, messages_enabled")
      .eq("id", storeId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) console.error("PublicStorefront: failed to load brand name", error);
        setBrandName(data?.brand_name ?? "");
        setOwnerId(data?.owner_id ?? null);
        setStoreLogo(data?.logo_url ?? null);
        setFeedEnabled(data?.feed_enabled ?? false);
        setMessagesEnabled(data?.messages_enabled ?? true);
      });
    return () => {
      cancelled = true;
    };
  }, [storeId, seed]);

  // Both of these are for a tap that hasn't happened yet, so they wait until
  // the first screen (and its images) has loaded instead of competing with it
  // on a slow connection.
  const pageLoaded = useAfterPageLoad();
  // Who's chatting from this storefront (see buyer-session.ts). Started here,
  // before the loading return below, so it's signed in by the time anyone
  // taps Messages or a product's message button.
  const buyer = useStorefrontBuyer(pageLoaded ? ownerId : null);
  // Start the Home feed (posts, then the first video) loading as soon as the
  // page has settled, so tapping Home is close to instant.
  const { user: feedViewer } = useSession();
  useEffect(() => {
    if (feedEnabled && pageLoaded) prefetchStoreFeed(storeId, feedViewer?.id ?? null);
  }, [feedEnabled, storeId, feedViewer?.id, pageLoaded]);

  if (themeLoading || savedLoading || brandName === null) {
    // min-h-full so the sheet holds a consistent shape while data is still
    // in flight, same as the loaded return below -- there's no real
    // background color to paint yet (that's the theme still loading), so
    // this is a brief, unavoidable neutral flash before the theme's own
    // colors land, not the persistent black bleed the loaded path fixes.
    return <div className="min-h-full py-12 text-center text-[13px] text-white/40">Loading…</div>;
  }

  const state: ThemeEditState = {
    ...createInitialEditState(),
    ...saved,
    // A saved row with no real photos (never uploaded, or every one since
    // cleared) still needs something to show on a live storefront — an
    // empty hero reads as broken, not as a deliberate look. Only a genuinely
    // non-empty saved list overrides the theme's own placeholder photos.
    slideshowImages: saved?.slideshowImages.length ? saved.slideshowImages : HERO_SLIDESHOW_IMAGES,
  };

  const editing: ThemeEditingProps = {
    isEditing: false,
    logoMode: state.logoMode,
    onLogoModeChange: noop,
    logoImage: storeLogo ?? state.logoImage,
    onLogoChange: noop,
    slideshowImages: state.slideshowImages,
    onAddSlideshowImages: noop,
    onRemoveSlideshowImage: noop,
    onClearSlideshow: noop,
    slideshowCrops: state.slideshowCrops,
    onSlideshowCropChange: noop,
    slideshowAspectRatio: state.slideshowAspectRatio,
    onSlideshowAspectRatioChange: noop,
    tileCrops: state.tileCrops,
    onTileCropChange: noop,
    text: state.text,
    onTextChange: noop,
    textFonts: state.textFonts,
    onTextFontChange: noop,
    hiddenBlocks: state.hiddenBlocks,
    onRemoveBlock: noop,
    onRestoreBlock: noop,
    layoutId: state.layoutId,
    onLayoutChange: noop,
    columns: state.columns,
    onColumnsChange: noop,
    plainTiles: state.plainTiles,
    onPlainTilesChange: noop,
    onTileTapBlocked: noop,
    stickyBottom: state.stickyBottom,
    desktopHero: state.desktopHero,
  };

  // The theme's own background, not a color invented for this wrapper — same
  // lookup store-theme-selector.tsx's card swatch uses. min-h-full plus
  // pb-24 (moved here from the route files' scroll container) means this div
  // — not just FullPreview's content — fills the sheet all the way to its
  // rounded bottom corners, so short content or the bottom padding never
  // falls through to the app's hardcoded black (see styles.css).
  // Falls back through specForTheme, the exact same fallback FullPreview's
  // own `default:` case uses for a slug that matches no THEMES entry (a
  // store_themes row with nothing behind it -- see that case's comment) --
  // without this, the wrapper would go transparent (back to the black it's
  // fixing) while the content it wraps still renders a real fallback spec.
  const background = THEMES.find((t) => t.id === themeId)?.background ?? specForTheme(themeId).bg;

  return (
    // overflow-x-clip: same sideways-drag guard as ThemePreviewSheet's frame.
    // The search context wraps the nav too: on desktop its search box lives in
    // the top bar, not in the theme's header.
    <StorefrontSearchContext.Provider value={{ query: searchQuery, setQuery: setSearchQuery }}>
      <StorefrontChatContext.Provider
        value={{
          ...buyer,
          ownerId,
          storeName: brandName || null,
          feedEnabled,
          messagesEnabled,
          openMessages: () => setTab("messages"),
          afterSend: (what) => {
            // Signed-out buyers only, and not the seller trying their own
            // store in the editor. A chat line asks once a visit, not per line.
            if (!buyer.anonymous || preview) return;
            if (what === "chat") {
              if (askedInChat.current) return;
              askedInChat.current = true;
            }
            setSignInAsk(what);
          },
        }}
      >
        {signInAsk && (
          <BuyerSignInSheet
            title={signInAsk === "offer" ? "Offer sent" : "Message sent"}
            intro={`Sign in so ${brandName || "the seller"}'s reply reaches you, on any phone. No password.`}
            onClose={() => setSignInAsk(null)}
          />
        )}
        {preview && <AnonymousBuyerBanner anonymous={buyer.anonymous} />}
        {/* From md up the nav is a fixed top bar (StorefrontNav), so every tab
          starts 64px down. Phones have no bar here: the pill sits at the bottom. */}
        {/* The top bar's spacer -- off with the bar (StorefrontNav). */}
        {!threadOpen && <div aria-hidden="true" className="hidden h-16" />}
        {tab === "messages" ? (
          <div className="bg-chat-bg" style={{ minHeight: "100dvh" }}>
            <StorefrontMessages
              storeId={storeId}
              onThreadOpenChange={setThreadOpen}
              initialFolder={initialFolder}
            />
          </div>
        ) : tab === "home" ? (
          // One screen tall: 100dvh on a page (Home preview), clamped to the
          // sheet's height inside the website's storefront sheet. From md up the
          // 64px top bar (and its spacer) sits above, so the feed is that much
          // shorter: one screen minus the bar.
          <div className="h-dvh max-h-full">
            <StorefrontFeed storeId={storeId} storePicture={storeLogo} />
          </div>
        ) : (
          // @container: the layout below answers to this box's own width, not the
          // window's, so the theme editor's 430px phone frame (which has no such
          // ancestor) stays a phone on a laptop. Fixed-position pieces (the nav,
          // the product and collection pages, notices) all sit outside it or are
          // portaled to <body>, because a container also contains fixed children.
          <div
            ref={rootRef}
            // While the buyer searches, the store's name and slogan step aside
            // so the matching products sit right under the search bar.
            data-searching={searchQuery.trim() ? "" : undefined}
            className="@container min-h-full overflow-x-clip pb-28 data-[searching]:[&_[data-hero]]:hidden"
            style={{ background }}
          >
            <LiveStorefrontContext.Provider value={true}>
              <StorefrontStoreIdContext.Provider value={storeId}>
                <StorefrontPagesContext.Provider value={pagesValue}>
                  <FullPreview
                    themeId={themeId}
                    editing={editing}
                    storeId={storeId}
                    brandName={brandName}
                  />
                </StorefrontPagesContext.Provider>
              </StorefrontStoreIdContext.Provider>
            </LiveStorefrontContext.Provider>
          </div>
        )}
        {!threadOpen && (
          <StorefrontNav
            storeId={storeId}
            active={tab}
            showFeed={feedEnabled}
            showMessages={messagesShown}
            overPage={openPages > 0}
            onSelect={(next) => {
              // Over a product or collection page, any tab closes it; Shop
              // just returns to the shop underneath, where it was.
              if (openPages > 0) {
                [...pageClosers.current].forEach((close) => close());
                if (next === "shop") return;
              }
              setTab(next);
              rootRef.current?.scrollIntoView({ block: "start" });
            }}
            preview={preview}
            brandName={brandName}
            logo={storeLogo}
            barBg={tab === "shop" ? background : "#000000"}
          />
        )}
      </StorefrontChatContext.Provider>
    </StorefrontSearchContext.Provider>
  );
}

/** The widest a phone preview gets, and the narrowest storefront that still
 *  lays out as desktop (@5xl, 64rem). The frame is a @container, so its width
 *  -- not the window's -- decides which layout the storefront shows. */
const PHONE_W = 430;
// 1024 for the storefront itself, plus the frame's 3px borders and room for a
// classic (Windows) scrollbar inside it: at exactly 1024 the @container came
// out ~1003px and the desktop grid fell back to 3 columns.
const DESKTOP_MIN_W = 1024 + 6 + 17;

/** Sizes the preview frame to the space beside the controls. Always the full
 *  height, and never scaled down when it fits: a phone is shown at 100%, and
 *  desktop takes every pixel of width it has. Only a screen too narrow for a
 *  desktop layout (a phone previewing Desktop) zooms out to show it whole.
 *  `w`/`h` are layout pixels, drawn at `zoom`. */
/** Desktop is drawn as a laptop: a bezel around the screen and the base
 *  under it (the Website tab's sample uses the same look). */
const LAPTOP_BEZEL = 10;
const LAPTOP_BASE = 16;

function previewFrame(device: "phone" | "desktop", availW: number, availH: number) {
  if (!availW || !availH) return { w: PHONE_W, h: 600, zoom: 1 };
  if (device === "phone") return { w: Math.min(PHONE_W, availW), h: availH, zoom: 1 };
  // A laptop screen: 16:10, at a laptop's width, scaled down to fit. It used
  // to take every pixel of height the sheet had, which on a phone made a
  // tall, narrow "desktop" that read as a tablet.
  const roomW = availW - LAPTOP_BEZEL * 2;
  const roomH = availH - LAPTOP_BEZEL * 2 - LAPTOP_BASE;
  const zoom = Math.min(1, roomW / DESKTOP_MIN_W);
  const w = roomW / zoom;
  const h = Math.min(w * 0.625, roomH / zoom);
  return { w, h, zoom };
}

export function ThemePreviewSheet({
  theme,
  isSelected,
  onClose,
  onSelect,
  onApply,
  initialMode = "view",
}: {
  theme: Theme;
  isSelected: boolean;
  onClose: () => void;
  onSelect: () => void;
  /** Makes this the store's theme without closing the sheet: Save does it
   *  (Diadem, 2026-12-09 -- there's no separate "Use this theme" button in
   *  here any more; saving your edits to a theme means you want it). */
  onApply: () => void;
  /** Lets the theme grid send sellers straight into edit mode via its own
   * "Edit" button, without changing what the in-sheet Edit pill does. */
  initialMode?: "view" | "edit";
}) {
  const { store, storeId } = useActiveStore();
  // The one store picture (stores.logo_url): shown in the editor and written
  // by its logo picker, so it stays the same picture everywhere.
  const [storeLogo, setStoreLogo] = useState<string | null>(null);
  useEffect(() => {
    if (!storeId) return;
    let cancelled = false;
    // stores.logo_url only -- not the theme fallback, which belongs to
    // whichever theme is applied, not the one being previewed here.
    void supabase
      .from("stores")
      .select("logo_url")
      .eq("id", storeId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setStoreLogo((current) => current ?? data?.logo_url ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [storeId]);
  // The real store name, same default-not-override rule as PublicStorefront
  // — falls back to the theme's own fictional demo brand only in the sliver
  // of time before useActiveStore resolves.
  const brandName = store?.brand_name ?? theme.demoBrand;
  const [mode, setMode] = useState<"view" | "edit">(initialMode);
  const [device, setDevice] = useState<"phone" | "desktop">("phone");
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setStage({ w: e.contentRect.width, h: e.contentRect.height }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const frame = previewFrame(device, stage.w, stage.h);
  // The theme grid underneath this sheet is a long scrolling page. Left
  // scrollable, iOS scrolls IT to bring a focused field clear of the
  // keyboard, which drags every fixed layer (this sheet included) away from
  // where Safari then draws the caret — the "cursor sits far below the text"
  // bug. Same failure .oak-locked-viewport exists for on the camera routes;
  // this hook is the variant that also restores the grid's scroll position.
  useBodyScrollLock(true);
  // A full-screen sheet: the dashboard's bottom nav would sit on top of it.
  useHideStoreNav(true);
  // `current` + `history` live in one state object on purpose: a setState
  // updater must be pure (React/StrictMode double-invokes it in dev to catch
  // exactly this), so `mutate` can't call a second setState from inside the
  // first one to record history as a side effect — that double-pushes under
  // StrictMode. One object, one updater, no nesting.
  const [editState, setEditState] = useState<{
    current: ThemeEditState;
    history: ThemeEditState[];
    future: ThemeEditState[];
  }>(() => ({
    current: {
      ...createInitialEditState(),
      // Seeded with the real default photos (not left as a "use defaults"
      // sentinel) so an explicit remove-down-to-zero is unambiguous — an
      // empty array always means "the seller removed every photo," never
      // "untouched."
      slideshowImages: HERO_SLIDESHOW_IMAGES,
    },
    history: [],
    future: [],
  }));
  const state = editState.current;
  const history = editState.history;
  const future = editState.future;
  const [hint, setHint] = useState<string | null>(null);
  // One timer, cleared on unmount and before each new hint. These were bare
  // setTimeouts, so closing the sheet mid-hint left a setState aimed at a
  // component that no longer existed, and two hints in quick succession let
  // the first one's timer wipe the second one's message early.
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashHint = useCallback((message: string | null, clearAfterMs?: number) => {
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    setHint(message);
    if (message && clearAfterMs) {
      hintTimerRef.current = setTimeout(() => setHint(null), clearAfterMs);
    }
  }, []);
  useEffect(() => {
    return () => {
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    };
  }, []);
  // Logo/slideshow uploads run in the background (background-upload.ts) and
  // survive this sheet closing -- but Save still shouldn't fire while one is
  // still in flight: handleSave reads `state` synchronously, so a save that
  // ran before the real url landed would persist the theme without that
  // photo, only to have the eventual upload complete for a sheet that's
  // already been saved and possibly closed.
  const [pendingUploadIds, setPendingUploadIds] = useState<Set<string>>(new Set());

  const {
    saved,
    loading: customizationLoading,
    loadFailed,
    save: saveCustomization,
  } = useThemeCustomization(theme.id);
  // A failed read blocks editing exactly like an unfinished one: either way
  // we don't know what's stored, and Save would overwrite it with defaults.
  const savedLoading = customizationLoading || loadFailed;
  // Applied once, the instant a saved row shows up — but skipped if the
  // seller has already started editing by the time it arrives. Without
  // hasEditedRef, a fetch that resolves after the first keystroke would
  // silently overwrite that in-progress edit with the (older) saved value.
  const appliedSavedRef = useRef(false);
  const hasEditedRef = useRef(false);
  useEffect(() => {
    if (!saved || appliedSavedRef.current || hasEditedRef.current) return;
    appliedSavedRef.current = true;
    setEditState((es) => ({
      current: {
        ...es.current,
        ...saved,
        // Same "empty saved list falls back to the placeholders" rule as
        // PublicStorefront — otherwise reopening a theme that was saved
        // before any photo was uploaded greets the seller with a blank
        // slideshow instead of the defaults they last saw.
        slideshowImages: saved.slideshowImages.length
          ? saved.slideshowImages
          : es.current.slideshowImages,
      },
      history: [],
      future: [],
    }));
  }, [saved]);

  function mutate(updater: (s: ThemeEditState) => ThemeEditState) {
    hasEditedRef.current = true;
    // A fresh edit invalidates whatever was undone before it — otherwise
    // redo could resurrect a branch that the seller has since diverged from.
    setEditState((es) => {
      const next = updater(es.current);
      // Re-tapping the layout already chosen, the tab already active, and so
      // on returns a fresh object with nothing actually different; recording
      // it left undo steps that visibly did nothing.
      if (sameEditState(next, es.current)) return es;
      return { current: next, history: [...es.history, es.current], future: [] };
    });
  }

  // Swaps a preview url for the real one once its background upload
  // resolves, WITHOUT pushing a new undo step -- the upload isn't a second
  // edit from the seller's point of view, just the first one (adding the
  // photo) finishing. If the seller has since undone that edit, or removed
  // the photo entirely, `updater` naturally no-ops (see each call site).
  //
  // Applied to EVERY snapshot in history/future too, not just current -- the
  // preview can have been pushed into history by a later edit (change a
  // colour while the upload is still running) before it resolves. Left
  // un-patched there, undo could bring back a snapshot still holding the
  // blob: url, which the upload's own 2500ms success-cleanup will have
  // already revoked by the time anyone saves it.
  function patchSilently(updater: (s: ThemeEditState) => ThemeEditState) {
    setEditState((es) => ({
      current: updater(es.current),
      history: es.history.map(updater),
      future: es.future.map(updater),
    }));
  }

  function markUploadDone(id: string) {
    setPendingUploadIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  function enterEdit() {
    setEditState((es) => ({ ...es, history: [], future: [] }));
    setMode("edit");
  }
  const stateRef = useRef(state);
  stateRef.current = state;
  const historyLengthRef = useRef(history.length);
  historyLengthRef.current = history.length;
  const [confirmLeave, setConfirmLeave] = useState<null | "close" | "select">(null);
  // Set while Save waits on "stick the bottom sections to the page?".
  // Carries the save's own continuation (close / use theme) through the
  // question.
  const [stickPrompt, setStickPrompt] = useState<null | { then?: () => void }>(null);
  const liveDrop = useStoreLiveDrop(storeId);
  // For "(current)" in the stick-to-page prompt: with no choice made yet,
  // what the storefront is doing right now is the 10-item default.
  const catalog = useStoreCatalogReadiness(storeId);

  // Text commits on blur, and on iOS tapping a button does not reliably blur
  // the field — so the last thing typed may not have reached state yet.
  // Blur whatever is focused, then run `next` a tick later, once that commit
  // has rendered into the refs it reads.
  function afterCommittingFocusedField(next: () => void) {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
    setTimeout(next, 0);
  }

  // Leaving with unsaved edits asks first — the header X and "Use this
  // theme" both used to drop a whole session's work without a word. Checked
  // after the focused field commits, or a line still being typed (the only
  // edit, possibly) would slip out unasked.
  function guardLeave(kind: "close" | "select") {
    afterCommittingFocusedField(() => {
      if (mode === "edit" && historyLengthRef.current > 0) {
        setConfirmLeave(kind);
        return;
      }
      if (kind === "close") onClose();
      else onSelect();
    });
  }

  /** `then` runs only after a successful save — the leave dialog's "Save
   *  changes" uses it to carry on closing, or selecting, once it's written. */
  function handleSave(then?: () => void) {
    if (savedLoading) return;
    if (pendingUploadIds.size > 0) {
      // Said out loud: from the leave dialog, a silent return here looked
      // like Save simply didn't work.
      flashHint("Still uploading a photo — try again in a moment", 3000);
      return;
    }
    afterCommittingFocusedField(() => runSave(then));
  }

  // `stick` is the seller's answer to the stick-to-page question. Undefined
  // means "not asked yet": when the layout has anything below the grid, the
  // save pauses on that question first (stickPrompt), and the answer comes
  // back in here as part of the same save, so it's one write rather than two.
  function runSave(then?: () => void, stick?: boolean) {
    if (
      stick === undefined &&
      // Only asked when the storefront's catalog (collections plus the
      // products outside them) has more than 10 tiles -- below that there's
      // nothing to stick.
      stickyOptionAvailable(catalog.gridItemCount) &&
      blocksBelowGrid(stateRef.current.layoutId, stateRef.current.hiddenBlocks, liveDrop !== null)
        .length > 0
    ) {
      setStickPrompt({ then });
      return;
    }
    const snapshot =
      stick === undefined ? stateRef.current : { ...stateRef.current, stickyBottom: stick };
    if (snapshot !== stateRef.current) {
      // Not an undo step: it's part of saving, and history is cleared on
      // success anyway.
      setEditState((es) => ({ ...es, current: snapshot }));
    }
    // A photo whose upload failed stays on screen as its local blob: preview.
    // Saving that would write a url that only ever existed in this tab, and
    // the public storefront would show a broken image for good.
    const local = (u: string | null) => u?.startsWith("blob:") ?? false;
    if (local(snapshot.logoImage) || snapshot.slideshowImages.some(local)) {
      flashHint("A photo didn't upload — remove it or retry it first", 3500);
      return;
    }
    flashHint("Saving…");
    void saveCustomization(snapshot).then((error) => {
      if (error) {
        // Stay in edit mode on failure: dropping to view made a failed save
        // look exactly like a successful one, and the seller walked away
        // from work that was never written.
        flashHint(error, 3000);
        return;
      }
      setEditState((es) => ({ ...es, history: [], future: [] }));
      setMode("view");
      if (isSelected) flashHint(null);
      else {
        onApply();
        flashHint(`Saved — your store now uses ${theme.name}`, 2500);
      }
      then?.();
    });
  }
  function handleUndo() {
    setEditState((es) => {
      if (es.history.length === 0) return es;
      return {
        current: es.history[es.history.length - 1],
        history: es.history.slice(0, -1),
        future: [es.current, ...es.future],
      };
    });
  }
  function handleRedo() {
    setEditState((es) => {
      if (es.future.length === 0) return es;
      return {
        current: es.future[0],
        history: [...es.history, es.current],
        future: es.future.slice(1),
      };
    });
  }

  const editingProps: ThemeEditingProps = useMemo(
    () => ({
      // Held off until the saved customization has loaded: an edit made
      // before then blocks that row from applying (hasEditedRef), and Save
      // would then write defaults over the seller's stored logo, photos and
      // copy. Usually a fraction of a second.
      isEditing: mode === "edit" && !savedLoading,
      logoMode: state.logoMode,
      onLogoModeChange: (logoMode) => {
        mutate((s) => ({ ...s, logoMode }));
      },
      logoImage: storeLogo ?? state.logoImage,
      onLogoChange: (file) => {
        const { id, previewUrl } = startBackgroundUpload(file, "store-theme-image", "theme logo");
        mutate((s) => ({ ...s, logoImage: previewUrl }));
        setStoreLogo(previewUrl);
        setPendingUploadIds((prev) => new Set(prev).add(id));
        onBackgroundUploadDone(id, (u) => {
          markUploadDone(id);
          if (u.status !== "success" || !u.url) return; // shared toast offers Retry
          const url = u.url;
          patchSilently((s) => (s.logoImage === previewUrl ? { ...s, logoImage: url } : s));
          // Also the store's own picture, so the profile, dashboard and
          // storefront all change with it.
          setStoreLogo(url);
          if (storeId) {
            saveStoreLogoUrl(storeId, url).catch((err) =>
              console.error("theme editor: could not save the store picture", err),
            );
          }
        });
      },
      slideshowImages: state.slideshowImages,
      onAddSlideshowImages: (files) => {
        const room = MAX_SLIDESHOW_IMAGES - state.slideshowImages.length;
        if (room <= 0) return;
        const picked = Array.from(files).slice(0, room);
        for (const file of picked) {
          const { id, previewUrl } = startBackgroundUpload(
            file,
            "store-theme-image",
            "slideshow photo",
          );
          mutate((s) => ({ ...s, slideshowImages: [...s.slideshowImages, previewUrl] }));
          setPendingUploadIds((prev) => new Set(prev).add(id));
          onBackgroundUploadDone(id, (u) => {
            markUploadDone(id);
            if (u.status !== "success" || !u.url) return;
            const url = u.url;
            patchSilently((s) => {
              // Crops are keyed by src, so a crop set while the photo was
              // still uploading has to follow it to its real url, or it
              // snaps back to centre the moment the upload lands.
              const { [previewUrl]: crop, ...otherCrops } = s.slideshowCrops;
              return {
                ...s,
                slideshowImages: s.slideshowImages.map((img) => (img === previewUrl ? url : img)),
                slideshowCrops: crop ? { ...otherCrops, [url]: crop } : s.slideshowCrops,
              };
            });
          });
        }
      },
      onRemoveSlideshowImage: (index) => {
        mutate((s) => ({
          ...s,
          slideshowImages: s.slideshowImages.filter((_, i) => i !== index),
        }));
      },
      slideshowCrops: state.slideshowCrops,
      onSlideshowCropChange: (src, position) => {
        mutate((s) => ({ ...s, slideshowCrops: { ...s.slideshowCrops, [src]: position } }));
      },
      slideshowAspectRatio: state.slideshowAspectRatio,
      onSlideshowAspectRatioChange: (ratio) => {
        mutate((s) => ({ ...s, slideshowAspectRatio: ratio }));
      },
      tileCrops: state.tileCrops,
      onTileCropChange: (key, position) => {
        mutate((s) => ({ ...s, tileCrops: { ...s.tileCrops, [key]: position } }));
      },
      onClearSlideshow: () => {
        mutate((s) => ({ ...s, slideshowImages: [] }));
      },
      text: state.text,
      onTextChange: (field, value) => {
        mutate((s) => ({ ...s, text: { ...s.text, [field]: value } }));
      },
      textFonts: state.textFonts,
      onTextFontChange: (field, font) => {
        mutate((s) => ({ ...s, textFonts: { ...s.textFonts, [field]: font } }));
      },
      hiddenBlocks: state.hiddenBlocks,
      onRemoveBlock: (block: RemovableBlockId) => {
        // Guarded against a double-add: hiddenBlocks is drawn as a list of
        // restore buttons now, and a duplicate would render two of the same.
        mutate((s) =>
          s.hiddenBlocks.includes(block) ? s : { ...s, hiddenBlocks: [...s.hiddenBlocks, block] },
        );
      },
      onRestoreBlock: (block: RemovableBlockId) => {
        mutate((s) => ({ ...s, hiddenBlocks: s.hiddenBlocks.filter((b) => b !== block) }));
      },
      layoutId: state.layoutId,
      onLayoutChange: (id) => {
        mutate((s) => ({ ...s, layoutId: id }));
      },
      columns: state.columns,
      onColumnsChange: (columns) => {
        mutate((s) => ({ ...s, columns }));
      },
      plainTiles: state.plainTiles,
      onPlainTilesChange: (plainTiles) => {
        mutate((s) => ({ ...s, plainTiles }));
      },
      onTileTapBlocked: () => {
        flashHint("Edit these from the Products page", 2500);
      },
      stickyBottom: state.stickyBottom,
      desktopHero: state.desktopHero,
      onDesktopHeroChange: (hero) => {
        mutate((s) => ({ ...s, desktopHero: hero }));
      },
    }),
    [mode, state, flashHint, savedLoading],
  );

  const closeButton = (
    <button
      type="button"
      onClick={() => guardLeave("close")}
      aria-label="Close preview"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
    >
      <X size={22} />
    </button>
  );
  // No "Use this theme" here: Save puts the theme on the store. The right
  // side of the phone header says so once it's the store's theme, and
  // otherwise just balances the close button so the name stays centred.
  const inUseBadge = isSelected ? (
    <span className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-[13px] font-semibold text-white">
      <Check size={15} strokeWidth={2.5} /> In use
    </span>
  ) : (
    <span className="w-11 shrink-0" aria-hidden="true" />
  );
  // Phone / Desktop. Icon-only in the phone toolbar, where the edit controls
  // already fill the row; labelled in the side rail.
  const deviceToggle = (labelled: boolean) => (
    <div
      role="radiogroup"
      aria-label="Preview size"
      className={`flex shrink-0 rounded-full bg-white/10 p-1 ${labelled ? "w-full" : ""}`}
    >
      {(
        [
          ["phone", Smartphone, "Phone"],
          ["desktop", Monitor, "Desktop"],
        ] as const
      ).map(([value, Icon, label]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={device === value}
          aria-label={label}
          onClick={() => setDevice(value)}
          className={`flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full text-[14px] font-semibold transition-colors ${
            labelled ? "px-3" : "w-10"
          } ${device === value ? "bg-white text-neutral-900" : "text-white/60 hover:text-white"}`}
        >
          <Icon size={16} />
          {labelled && label}
        </button>
      ))}
    </div>
  );
  const layoutMenu = (trigger: ReactNode, side: "bottom" | "right") => (
    <Popover>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align={side === "right" ? "start" : "end"}
        side={side}
        className="w-64 border-white/10 bg-neutral-900 p-2 text-white"
      >
        {state.hiddenBlocks.some((b) => !RETIRED_BLOCKS.includes(b)) && (
          <div className="mb-1 border-b border-white/10 pb-1.5">
            <p className="px-3 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/40">
              Hidden sections
            </p>
            {state.hiddenBlocks
              .filter((b) => !RETIRED_BLOCKS.includes(b))
              .map((block) => (
                <button
                  key={block}
                  type="button"
                  onClick={() => editingProps.onRestoreBlock(block)}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left hover:bg-white/10"
                >
                  <span className="text-[14px] font-medium text-white">
                    {REMOVABLE_BLOCK_LABELS[block]}
                  </span>
                  <Plus size={16} className="shrink-0 text-white/60" />
                </button>
              ))}
          </div>
        )}
        {pickableLayouts().map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => editingProps.onLayoutChange(preset.id)}
            className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left hover:bg-white/10"
          >
            <span>
              <span className="block text-[14px] font-medium text-white">{preset.name}</span>
              <span className="block text-[12px] text-white/50">{preset.hint}</span>
            </span>
            {sameLiveOrder(state.layoutId, preset.id) && (
              <CheckIcon size={16} className="shrink-0 text-white/80" />
            )}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
  const undoRedo = (
    <>
      <button
        type="button"
        onClick={handleUndo}
        disabled={history.length === 0}
        aria-label="Undo last edit"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/70 hover:bg-white/15 hover:text-white disabled:pointer-events-none disabled:opacity-30"
      >
        {/* Undo2, not ArrowLeft — the view-mode Back button in the phone
            toolbar is an ArrowLeft, and the two read as one. */}
        <Undo2 size={20} strokeWidth={1.8} />
      </button>
      <button
        type="button"
        onClick={handleRedo}
        disabled={future.length === 0}
        aria-label="Redo last undone edit"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/70 hover:bg-white/15 hover:text-white disabled:pointer-events-none disabled:opacity-30"
      >
        <Redo2 size={20} strokeWidth={1.8} />
      </button>
    </>
  );
  const saveButton = (extra: string) => (
    <button
      type="button"
      onClick={() => handleSave()}
      disabled={pendingUploadIds.size > 0 || savedLoading}
      className={`h-11 shrink-0 rounded-full bg-white px-5 text-[15px] font-semibold text-neutral-900 hover:bg-white/90 disabled:opacity-50 ${extra}`}
    >
      {loadFailed
        ? "Couldn't load"
        : savedLoading
          ? "Loading…"
          : pendingUploadIds.size > 0
            ? "Uploading…"
            : "Save"}
    </button>
  );
  const editButton = (extra: string) => (
    <button
      type="button"
      onClick={enterEdit}
      className={`flex items-center justify-center gap-2 rounded-full bg-white/10 px-5 py-3 text-[16px] font-semibold text-white/80 hover:bg-white/15 hover:text-white ${extra}`}
    >
      <Pencil size={18} />
      Edit
    </button>
  );

  return (
    // Laptop and up: the controls are a rail BESIDE the storefront, not a
    // stack of bars above it, so the store gets the whole height at its real
    // size -- a preview shrunk to make room for its own buttons is one nobody
    // can judge or edit. Phones keep a header and a one-row toolbar.
    <div className="fixed inset-0 z-50 flex flex-col bg-neutral-950 animate-in fade-in duration-250 ease-out sm:flex-row">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/10 bg-neutral-950/95 px-4 py-3.5 backdrop-blur sm:hidden">
        {closeButton}
        {/* min-w-0 + truncate: a 33-character tracked eyebrow wrapped to two
            or three lines on a 360px phone and made the whole bar jump. */}
        <div className="min-w-0 flex-1 px-2 text-center">
          <p className="truncate text-[19px] font-semibold text-white">{theme.name}</p>
          <p className="truncate text-[11px] uppercase tracking-[0.14em] text-white/40">
            {theme.eyebrow}
          </p>
        </div>
        {inUseBadge}
      </div>

      <aside className="hidden w-60 shrink-0 flex-col gap-4 overflow-y-auto border-r border-white/10 px-4 py-4 sm:flex">
        <div className="flex items-start gap-1">
          {closeButton}
          <div className="min-w-0 pt-1">
            <p className="text-[18px] font-semibold leading-tight text-white">{theme.name}</p>
            <p className="mt-1 text-[10.5px] uppercase leading-snug tracking-[0.14em] text-white/40">
              {theme.eyebrow}
            </p>
          </div>
        </div>
        {isSelected && (
          <span className="flex h-11 w-full items-center justify-center gap-1.5 rounded-full bg-white/10 text-[14px] font-semibold text-white">
            <Check size={15} strokeWidth={2.5} /> In use on your store
          </span>
        )}
        <div className="h-px shrink-0 bg-white/10" />
        <p className="-mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/40">
          Preview on
        </p>
        {deviceToggle(true)}
        <div className="h-px shrink-0 bg-white/10" />
        {mode === "view" ? (
          editButton("w-full")
        ) : (
          <div className="flex flex-col gap-2">
            {saveButton("w-full")}
            <div className="flex gap-2">
              {undoRedo}
              {layoutMenu(
                <button
                  type="button"
                  className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-white/10 text-[15px] font-semibold text-white/80 hover:bg-white/15 hover:text-white"
                >
                  <LayoutGrid size={17} />
                  Layout
                </button>,
                "right",
              )}
            </div>
          </div>
        )}
      </aside>

      {/* No page scroll here: the frame is sized to the space it has
          (previewFrame), so the whole storefront is on screen and only the
          storefront inside it scrolls. */}
      {/* Phones: no bottom padding, so the preview runs to the bottom edge of
          the screen like a sheet instead of stopping short above a gap. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col px-2 pt-3 sm:px-6 sm:py-5">
        <div className="mx-auto mb-3 flex w-full max-w-[430px] shrink-0 items-center justify-between gap-2 sm:hidden">
          {mode === "view" ? (
            <>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close preview"
                className="flex h-11 w-11 items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
              >
                <ArrowLeft size={20} strokeWidth={1.8} />
              </button>
              {deviceToggle(false)}
              {editButton("")}
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                {saveButton("")}
                {undoRedo}
              </div>
              {deviceToggle(false)}
              {layoutMenu(
                <button
                  type="button"
                  aria-label="Layout"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 hover:bg-white/15 hover:text-white"
                >
                  <LayoutGrid size={18} />
                </button>,
                "bottom",
              )}
            </>
          )}
        </div>
        {/* Desktop squeezed onto a small screen: everything in the frame is
            drawn at a fraction of its size, too small to tap or edit. Say so
            rather than let a seller fight 15px controls. */}
        {mode === "edit" && device === "desktop" && frame.zoom < 0.8 && (
          <p className="mx-auto mb-3 max-w-[430px] shrink-0 rounded-xl bg-white/10 px-4 py-2.5 text-center text-[13px] leading-snug text-white/80">
            Desktop is shrunk to fit this screen.{" "}
            <button
              type="button"
              onClick={() => setDevice("phone")}
              className="font-semibold text-white underline underline-offset-2"
            >
              Edit on Phone
            </button>{" "}
            or on a bigger screen.
          </p>
        )}
        <div
          ref={stageRef}
          className={`flex min-h-0 w-full flex-1 justify-center ${
            device === "desktop" ? "flex-col items-center" : ""
          }`}
        >
          {/* Only Desktop on a too-small screen (an iPad, a phone) is drawn
              smaller. That used to be CSS `zoom`, which Safari applies unlike
              Chrome -- rem-based radii and the frame's shape came out wrong on
              iPads while every Chrome test looked right. So the shrunk case is
              now a box of the drawn size holding the full-size frame scaled
              down with a transform, which every browser draws the same.
              Unshrunk (zoom 1) nothing is transformed, so the storefront's
              fixed-position sheets still anchor to the screen as before; in
              the shrunk case they anchor to the frame, i.e. stay inside the
              preview, which is what a preview should do anyway. */}
          <div
            className="shrink-0"
            // Desktop: the laptop's bezel, around the screen.
            style={
              device === "desktop"
                ? {
                    padding: LAPTOP_BEZEL,
                    background: "#171717",
                    borderRadius: 18,
                    boxShadow: "0 30px 80px rgba(0,0,0,0.55)",
                  }
                : undefined
            }
          >
            <div
              className="shrink-0"
              style={{ width: frame.w * frame.zoom, height: frame.h * frame.zoom }}
            >
              <div
                className={`relative shrink-0 overflow-hidden bg-neutral-900 ${
                  device === "desktop"
                    ? "rounded-[6px]"
                    : "rounded-t-[2.5rem] border-[3px] border-b-0 border-neutral-900 shadow-[0_30px_80px_rgba(0,0,0,0.55)] sm:rounded-b-[2.5rem] sm:border-b-[3px]"
                }`}
                style={{
                  width: frame.w,
                  height: frame.h,
                  ...(frame.zoom < 1
                    ? { transform: `scale(${frame.zoom})`, transformOrigin: "top left" }
                    : null),
                }}
              >
                {/* overflow-y-auto alone makes the x axis scrollable too, and edit
              mode carries things that poke past the frame's right edge (the
              remove dots, counter-scaled fields), so the whole storefront
              could be dragged sideways — and iOS scrolled it sideways on its
              own to chase the caret. The clip wrapper leaves nothing to
              scroll to. It has to be a separate element: clip on one axis of
              a scroll container computes to hidden, which is still
              programmatically scrollable, and that is exactly what focus
              does. */}
                <div className="h-full overflow-y-auto">
                  {/* @container: the storefront's wide layout answers to this
                frame's width, so Desktop shows the real laptop layout and
                Phone stays a phone on a laptop. */}
                  <div className="@container overflow-x-clip">
                    <FullPreview
                      themeId={theme.id}
                      editing={editingProps}
                      storeId={storeId}
                      brandName={brandName}
                    />
                  </div>
                </div>
                {hint && (
                  // w-max + a cap: a bare left-1/2 box is only half the frame
                  // wide, so longer hints broke into a lumpy two-line pill.
                  <div className="pointer-events-none absolute bottom-4 left-1/2 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-2xl bg-black/80 px-4 py-2 text-center text-[13px] leading-snug text-white backdrop-blur">
                    {hint}
                  </div>
                )}
              </div>
            </div>
          </div>
          {/* The laptop's base, under the screen. */}
          {device === "desktop" && (
            <div
              className="shrink-0 rounded-b-[10px] bg-neutral-700"
              style={{
                width: Math.min(stage.w, (frame.w * frame.zoom + LAPTOP_BEZEL * 2) * 1.12),
                height: LAPTOP_BASE - 4,
              }}
            />
          )}
        </div>
      </div>

      {stickPrompt && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 px-4 pb-8 animate-in fade-in duration-200 sm:items-center"
          // Backdrop = not now: the save is abandoned, and the seller stays
          // in the editor with nothing lost.
          onClick={() => setStickPrompt(null)}
        >
          <div
            role="alertdialog"
            aria-labelledby="theme-stick-title"
            className="w-full max-w-sm rounded-2xl bg-neutral-900 p-5 text-white shadow-2xl ring-1 ring-white/10 animate-in slide-in-from-bottom-4 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <p id="theme-stick-title" className="text-[17px] font-semibold">
              Stick the bottom sections to the page?
            </p>
            <p className="mt-1.5 text-[14px] leading-snug text-white/60">
              Your{" "}
              {listJoin(
                blocksBelowGrid(state.layoutId, state.hiddenBlocks, liveDrop !== null).map(
                  (b) => BLOCK_NOUNS[b],
                ),
              )}{" "}
              stay on screen while your collections and products scroll under them. Good for stores
              with a lot of items. You can change it any time from the theme card.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              {[true, false].map((stick) => (
                <button
                  key={String(stick)}
                  type="button"
                  onClick={() => {
                    const then = stickPrompt.then;
                    setStickPrompt(null);
                    runSave(then, stick);
                  }}
                  className={`h-12 rounded-xl text-[15px] font-semibold ${
                    stick ? "bg-white text-neutral-900" : "bg-white/10 text-white"
                  }`}
                >
                  {stick ? "Stick them" : "Keep them at the end"}
                  {resolveStickyBottom(state.stickyBottom, catalog.gridItemCount) === stick && (
                    <span className="ml-1.5 font-normal opacity-60">(current)</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {confirmLeave && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 px-4 pb-8 animate-in fade-in duration-200 sm:items-center"
          onClick={() => setConfirmLeave(null)}
        >
          <div
            role="alertdialog"
            aria-labelledby="theme-leave-title"
            className="w-full max-w-sm rounded-2xl bg-neutral-900 p-5 text-white shadow-2xl ring-1 ring-white/10 animate-in slide-in-from-bottom-4 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <p id="theme-leave-title" className="text-[17px] font-semibold">
              Discard your edits?
            </p>
            <p className="mt-1.5 text-[14px] leading-snug text-white/60">
              You have changes to this theme that haven't been saved.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  const kind = confirmLeave;
                  setConfirmLeave(null);
                  handleSave(kind === "close" ? onClose : onSelect);
                }}
                className="h-12 rounded-xl bg-white text-[15px] font-semibold text-neutral-900"
              >
                Save changes
              </button>
              <button
                type="button"
                onClick={() => {
                  const kind = confirmLeave;
                  setConfirmLeave(null);
                  if (kind === "close") onClose();
                  else onSelect();
                }}
                className="h-12 rounded-xl bg-white/10 text-[15px] font-semibold text-red-300"
              >
                {confirmLeave === "close" ? "Discard and close" : "Discard and use theme"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmLeave(null)}
                className="h-12 rounded-xl text-[15px] font-medium text-white/60"
              >
                Keep editing
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import {
  Fragment,
  useContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { shareableStoreUrl } from "@/lib/store-host";
import { useStorefrontSeed } from "@/lib/storefront-seed";
import { productPageUrl } from "@/lib/product-address";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  GalleryHorizontal,
  GripHorizontal,
  Image as ImageIcon,
  LayoutGrid,
  Minus,
  MoreHorizontal,
  Move,
  Plus,
  RectangleHorizontal,
  Rows2,
  Search,
  Share2,
  ShoppingBag,
  Square,
  SquareDashed,
  Type as TypeIcon,
} from "lucide-react";
import { onOverlayEntry, useOverlayHistory } from "@/hooks/use-overlay-history";
import productPlaceholder from "@/assets/Store theme placeholder images/Products and collection image placeholder.jpg";
import { ThemeText } from "./EditableText";
import { cdnSrcSet, IMAGE_SIZES } from "@/lib/cdn-image";
import { LogoEditor } from "@/components/store/LogoEditor";
import { MAX_SLIDESHOW_IMAGES, type CropPosition, type ThemeEditingProps } from "./edit-types";
import { formatCommunityCount, useStoreCommunityCounts } from "./useStoreCommunityCounts";
import { useStorefrontCatalog, type PreviewTile, type TilePhoto } from "./storefront-catalog";
import { LiveStorefrontContext } from "./live-storefront";
import { AllProductsPage } from "./AllProductsPage";
import { CollectionPage } from "./CollectionPage";
import { MoreProducts } from "./MoreProducts";
import { titleMatches } from "./product-search";
import { useProductPages } from "./use-product-pages";
import { DropPage, OPEN_DROP_EVENT, type OpenDropDetail } from "./DropPage";
import { ProductPage } from "./ProductPage";
import { useProductTileMenu } from "./ProductTileMenu";
import { readStorefrontLook, type StorefrontLook } from "./storefront-look";
import { readableTextColor } from "./colors";
import { alpha, isDark } from "./theme-spec";
import { GLASS_RIM, glassClear } from "@/lib/liquid-glass";
import { useStoreLiveDrop } from "@/hooks/use-store-live-drop";
import { dropCountdown, formatCountdown, type LiveDrop } from "@/lib/drops";
import {
  liveOrder,
  blocksBelowGrid,
  resolveStickyBottom,
  type ArrangeableBlockId,
} from "./layout-presets";
import { useStoreCatalogReadiness } from "@/hooks/use-store-catalog-readiness";
import { useStoreShippingPolicy } from "@/hooks/use-store-shipping-policy";
import { ShippingPolicyDialog } from "./ShippingPolicyDialog";
import {
  StorefrontSearchContext,
  StorefrontStoreIdContext,
  LiveStorefrontContext as LiveCtx,
} from "./live-storefront";
import { useStoreHandle } from "@/hooks/use-store-handle";
import { useLockedBanner } from "@/components/LockedBanner";
import { useNavigate as useStorefrontNavigate } from "@tanstack/react-router";

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

// A photo bound by a fixed crop frame needs a narrower zoom range than a
// free-floating sticker/text layer (see LayerOverlay.tsx's 0.15-8, for
// content that can be arbitrarily tiny or huge on an open canvas).
const CROP_MIN_SCALE = 0.5;
const CROP_MAX_SCALE = 3;

// Drag-to-reposition image, used anywhere a fixed-aspect container crops a
// seller's photo (slideshow slide, collection/product tile). Not editable:
// a plain <img> with the stored (or centered) object-position. Editable: a
// small handle (bottom-right) is the only draggable surface — NOT the whole
// photo. touch-action:none has to live somewhere to stop a touch drag from
// also panning the page, and if it covered the full image (most of the
// screen on a phone) it would swallow every scroll gesture starting there
// too, not just drag gestures — that's what made every edit sheet except
// the shortest one feel unscrollable. Confined to the handle, the photo
// itself is normal scrollable content; only that one small grab point
// opts out. Repositioning only commits — one history entry, not one per
// pointermove — on release, and a real drag suppresses the click that
// would otherwise reach the tile's own onClick underneath.
function CroppableImage({
  src,
  alt = "",
  position,
  onPositionChange,
  editable,
  sizes,
  priority,
  lazy,
}: {
  src: string;
  alt?: string;
  position?: CropPosition;
  onPositionChange?: (position: CropPosition) => void;
  editable?: boolean;
  /** The slot's CSS width (IMAGE_SIZES), so a resized copy is fetched
   *  instead of the original (lib/cdn-image.ts). */
  sizes?: string;
  /** true: the page's main image (the first hero slide), fetched first.
   *  false: another hero slide, fetched after it. */
  priority?: boolean;
  /** Below the fold: fetched only as it nears the screen. */
  lazy?: boolean;
}) {
  const savedPos = position ?? { x: 50, y: 50 };
  const savedScale = savedPos.scale ?? 1;
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origin: CropPosition;
    current: CropPosition;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  // Live pointers on the image itself (not the reposition handle) — a lone
  // first finger is just recorded here and otherwise ignored, so single-
  // finger taps/swipes (the tile's own onTap, a carousel's snap-scroll) are
  // untouched; only a second finger landing turns this into a pinch. See
  // LayerOverlay.tsx for the same "upgrade on second pointer" shape.
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ startDistance: number; startScale: number; current: number } | null>(
    null,
  );

  function pinchDistance(pts: { x: number; y: number }[]) {
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  }

  function handlePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!editable || !onPositionChange) return;
    e.stopPropagation();
    suppressClickRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origin: savedPos,
      current: savedPos,
      moved: false,
    };
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;
    // Dragging right should reveal more of the image's left edge, so the
    // focal point moves opposite the drag direction.
    // Spread from origin so a zoom set by pinching survives a later drag —
    // building a bare {x, y} here committed scale back to 1 on release.
    const next = {
      ...drag.origin,
      x: clamp(drag.origin.x - (dx / rect.width) * 100, 0, 100),
      y: clamp(drag.origin.y - (dy / rect.height) * 100, 0, 100),
    };
    // Committed from this ref, not from state — pointerup can land in the
    // same batched update flush as the preceding pointermove(s), in which
    // case a state read there would still see the pre-drag value.
    drag.current = next;
    // Written straight to the node rather than through setState. A state
    // update per pointermove re-rendered this image's whole subtree on every
    // frame of the drag, and inside the slideshow that meant every slide and
    // every handle with it — which is what made repositioning feel steppy
    // instead of stuck to the finger. React's own style prop reasserts the
    // same value on the commit below, so the two never disagree.
    if (imgRef.current) imgRef.current.style.objectPosition = `${next.x}% ${next.y}%`;
  }

  function endDrag(commit: boolean) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (commit && drag.moved) {
      suppressClickRef.current = true;
      onPositionChange?.(drag.current);
    } else if (imgRef.current) {
      // Nothing committed, so put the node back where React thinks it is.
      imgRef.current.style.objectPosition = `${savedPos.x}% ${savedPos.y}%`;
    }
  }

  function handleSuppressibleClick(e: ReactMouseEvent) {
    if (suppressClickRef.current) {
      e.stopPropagation();
      e.preventDefault();
      suppressClickRef.current = false;
    }
  }

  // Pinch-to-zoom, edit mode only — on the image itself, not the reposition
  // handle, since a two-finger gesture never competes with the single-finger
  // taps/swipes the container already needs to keep working.
  function handleContainerPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!editable || !onPositionChange) return;
    // A pinch never produces the click a drag does, so a flag it left set
    // would otherwise swallow the seller's next ordinary tap.
    if (pointersRef.current.size === 0) suppressClickRef.current = false;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size !== 2) return;
    // Second finger just landed — anchor the pinch on the current scale so
    // the image doesn't jump at the moment the gesture starts.
    const startDistance = pinchDistance([...pointersRef.current.values()]);
    pinchRef.current = { startDistance, startScale: savedScale, current: savedScale };
  }

  function handleContainerPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pinch = pinchRef.current;
    if (!pinch || pointersRef.current.size !== 2) return;
    const distance = pinchDistance([...pointersRef.current.values()]);
    const nextScale = clamp(
      pinch.startScale * (distance / pinch.startDistance),
      CROP_MIN_SCALE,
      CROP_MAX_SCALE,
    );
    pinch.current = nextScale;
    if (imgRef.current) imgRef.current.style.transform = `scale(${nextScale})`;
  }

  function endPinch(pointerId: number, commit: boolean) {
    pointersRef.current.delete(pointerId);
    const pinch = pinchRef.current;
    if (!pinch || pointersRef.current.size >= 2) return;
    pinchRef.current = null;
    if (commit && pinch.current !== pinch.startScale) {
      suppressClickRef.current = true;
      onPositionChange?.({ ...savedPos, scale: pinch.current });
    } else if (imgRef.current) {
      imgRef.current.style.transform = `scale(${savedScale})`;
    }
  }

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full"
      // pan-x pan-y, from the first touch: one-finger scrolling (the page,
      // a tile's photo strip) still belongs to the browser, but a pinch is
      // left to us. Browsers decide touch-action when a gesture STARTS, so
      // switching it on once the second finger landed was too late — the
      // page zoomed instead and cancelled the gesture.
      style={editable && onPositionChange ? { touchAction: "pan-x pan-y" } : undefined}
      onPointerDown={handleContainerPointerDown}
      onPointerMove={handleContainerPointerMove}
      onPointerUp={(e) => endPinch(e.pointerId, true)}
      onPointerCancel={(e) => endPinch(e.pointerId, false)}
      onClick={handleSuppressibleClick}
    >
      <img
        ref={imgRef}
        src={src}
        // The editor shows the full original; a cropped, zoomed photo there
        // needs every pixel.
        srcSet={editable || !sizes ? undefined : cdnSrcSet(src)}
        sizes={editable ? undefined : sizes}
        loading={lazy && !priority ? "lazy" : undefined}
        // A hero slide that isn't the first is told so (priority={false}):
        // React 19 preloads every eager <img> it server-renders, and five
        // full-size slides racing the first one is what slows the first.
        fetchPriority={priority ? "high" : priority === false ? "low" : undefined}
        decoding={priority ? undefined : "async"}
        alt={alt}
        draggable={false}
        className="h-full w-full object-cover"
        style={{
          objectPosition: `${savedPos.x}% ${savedPos.y}%`,
          transform: `scale(${savedScale})`,
        }}
      />
      {editable && onPositionChange && (
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => endDrag(true)}
          onPointerCancel={() => endDrag(false)}
          onClick={handleSuppressibleClick}
          style={{ touchAction: "none" }}
          // before: stretches the grab area to ~48px without making the
          // visible disc any bigger over the seller's photo.
          className="absolute bottom-1 right-1 flex h-9 w-9 cursor-move items-center justify-center rounded-full bg-black/55 text-white before:absolute before:-inset-1.5 before:content-[''] active:bg-black/75"
        >
          <Move size={16} />
        </div>
      )}
    </div>
  );
}

const MAX_DOTS = 4;

// At most four dots, however many photos there are — the active one simply
// cycles through them (photo 5 lights the first dot again), which is what
// keeps a sixteen-photo strip reading as four dots ticking over instead of a
// row of specks too small to count. Deliberately not a sliding window over
// absolute position: that pins the active dot in place through the whole
// middle of a long strip, so the dots look frozen while the photos move. With
// the strip endless in both directions there is no "how far along am I"
// to encode anyway.
function CarouselDots({ total, index }: { total: number; index: number }) {
  const count = Math.min(total, MAX_DOTS);
  const activeSlot = index % MAX_DOTS;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute bottom-2 left-2.5 flex items-center gap-[4px]"
      // A scrim pill behind these would box in the same corner the glass
      // button already occupies; a drop shadow keeps them legible over a pale
      // photo without adding a second surface.
      style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.55))" }}
    >
      {Array.from({ length: count }, (_, slot) => (
        // Keyed by slot, so the dots stay the same elements as the active one
        // moves and the opacity transition actually runs.
        <span
          key={slot}
          className="h-[6px] w-[6px] rounded-full bg-white transition-opacity duration-200"
          style={{ opacity: slot === activeSlot ? 1 : 0.45 }}
        />
      ))}
    </div>
  );
}

// One collection/product tile: a swipeable photo strip with its dots and (on
// products) the glass menu button, over a caption carrying the title, price
// and the variant counter. A shopper can look through everything the seller
// uploaded without leaving the storefront page.
//
// The gesture is native CSS scroll-snap on purpose. A JS pointer handler here
// would have to re-derive horizontal-vs-vertical intent for every touch and
// would be competing with the phone frame's own vertical scroll underneath;
// the browser already separates the two axes correctly, gives momentum for
// free, and — the part that matters most — suppresses the click at the end of
// a scrolling touch, so a swipe never also fires the tile's own tap handler.
//
// Each slide carries its own crop position (keyed by url, since a seller can
// reorder photos) rather than one position for the whole tile: photo 2 framed
// by photo 1's focal point is almost always wrong.
// The endless strip (clones at both ends, scrollLeft re-pointed once a swipe
// settles) glitched on phones: the jump fought momentum and snapping, so the
// strip stuttered or yanked mid-swipe. Switched off 2026-10-20 for a plain
// strip that stops at the first and last photo, like Instagram's.
const ENDLESS_TILE_STRIP = false;

export function CatalogTile({
  tile,
  mode,
  textColor,
  mutedColor,
  tileBg,
  accent,
  editing,
  onTap,
  href,
  onOpen,
  onMenu,
  plain = false,
}: {
  tile: PreviewTile;
  mode: "collections" | "products";
  /** No card around the tile, and a bigger name and price (the seller's
   *  "plain tiles" choice -- see ThemeEditState.plainTiles). */
  plain?: boolean;
  /** Collections: opens the collection's own page (the glass button when
   *  there's no menu: the editor's preview). */
  onOpen?: () => void;
  /** The glass button opens the tile menu -- a product's Add to cart / See
   *  related content / Make offer, a collection's Add to cart (every piece in
   *  it) -- given the button's box so it can sit beside it.
   *  Only the live storefront passes it; previews leave the button inert. */
  onMenu?: (tile: PreviewTile, anchor: DOMRect) => void;
  textColor: string;
  mutedColor: string;
  tileBg: string;
  accent: string;
  editing?: ThemeEditingProps;
  onTap: () => void;
  href?: string;
}) {
  const isEditing = editing?.isEditing ?? false;
  const Slide = href ? "a" : "div";
  const Caption = href ? "a" : "button";
  function openTile(event: ReactMouseEvent<HTMLElement>) {
    if (href) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      event.preventDefault();
    }
    onTap();
  }
  // A tile with no photo at all still gets one slide, so the placeholder is
  // framed and croppable exactly like a real photo.
  const photos: TilePhoto[] =
    tile.photos.length > 0 ? tile.photos : [{ url: productPlaceholder, variant: 0 }];
  const total = photos.length;
  const loop = ENDLESS_TILE_STRIP && total > 1;

  const [index, setIndex] = useState(0);
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Set while we reposition scrollLeft ourselves, so the scroll event that
  // reposition fires is not mistaken for the shopper swiping.
  const jumpingRef = useRef(false);
  const primedRef = useRef(false);
  const settleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The slide the strip last came to rest on (a slides[] index, so 1 is the
  // first real photo). A gesture may move at most one slide from here: see the
  // clamp in handleScroll.
  const restRef = useRef(1);

  // [last, ...photos, first]. Swiping off either end lands on a slide showing
  // the identical picture, which is then silently re-pointed at the real one
  // once the scroll settles — because a clone and its original are the same
  // image, nothing on screen moves during that reposition, only scrollLeft.
  // That is what makes the strip endless in both directions.
  const slides = loop ? [photos[total - 1], ...photos, photos[0]] : photos;

  // Primed from a callback ref rather than an effect: this runs during commit,
  // before the browser paints, so the tile never flashes the leading clone on
  // its way to the first real photo. (useLayoutEffect would do the same but
  // warns during SSR, and these tiles are server-rendered on a public
  // storefront.)
  function attachScroller(el: HTMLDivElement | null) {
    scrollerRef.current = el;
    if (!el || primedRef.current || !loop) return;
    const w = el.clientWidth;
    if (w === 0) return;
    jumpingRef.current = true;
    el.scrollLeft = w;
    primedRef.current = true;
    requestAnimationFrame(() => {
      jumpingRef.current = false;
    });
  }

  function settleLoop() {
    const el = scrollerRef.current;
    if (!el) return;
    const w = el.clientWidth;
    if (w === 0) return;
    const raw = Math.round(el.scrollLeft / w);
    const target = loop ? (raw === 0 ? total : raw === total + 1 ? 1 : null) : null;
    restRef.current = target ?? raw;
    if (target === null) {
      // Never rest between two photos. Setting scrollLeft mid-swipe (the clamp
      // in handleScroll) can cut the browser's own snap short and leave the
      // strip parked half on one photo, half on the next; finish it here.
      if (Math.abs(el.scrollLeft - raw * w) > 1) el.scrollTo({ left: raw * w, behavior: "smooth" });
      return;
    }
    jumpingRef.current = true;
    el.scrollLeft = target * w;
    requestAnimationFrame(() => {
      jumpingRef.current = false;
    });
  }

  function handleScroll() {
    const el = scrollerRef.current;
    if (!el || jumpingRef.current) return;
    const w = el.clientWidth;
    if (w === 0) return;
    // One photo per swipe, however hard the flick. scroll-snap-stop: always
    // (on the slides) is meant to guarantee that, but iOS Safari lets momentum
    // carry past it, so a fast swipe skipped photos. Hold the strip within one
    // slide of where it came to rest; the clamp's own scroll event lands inside
    // the window and does nothing further. restRef moves only when the strip
    // settles (settleLoop), so the window is fixed for the whole gesture,
    // momentum included, and it applies to a trackpad or wheel the same way.
    if (loop) {
      const min = (restRef.current - 1) * w;
      const max = (restRef.current + 1) * w;
      if (el.scrollLeft > max || el.scrollLeft < min)
        el.scrollLeft = clamp(el.scrollLeft, min, max);
    }
    const raw = Math.round(el.scrollLeft / w);
    const real = loop ? (raw - 1 + total) % total : clamp(raw, 0, total - 1);
    // Functional + equality-guarded: onScroll fires on nearly every frame of a
    // swipe, but the slide only actually changes a handful of times.
    setIndex((i) => (i === real ? i : real));
    // Debounced rather than run per-event: the wrap has to happen after
    // momentum stops, or it would yank the strip mid-flick.
    if (settleRef.current) clearTimeout(settleRef.current);
    settleRef.current = setTimeout(settleLoop, 140);
  }

  useEffect(() => {
    return () => {
      if (settleRef.current) clearTimeout(settleRef.current);
    };
  }, []);

  const variantNumber = (photos[index]?.variant ?? 0) + 1;

  return (
    <div
      className={plain ? "text-left" : "rounded-xl p-1 text-left"}
      style={plain ? undefined : { background: tileBg }}
    >
      <div
        className={`relative aspect-[4/5] w-full overflow-hidden rounded-lg ${plain ? "mb-2.5" : "mb-2"}`}
        style={{ background: `${accent}22` }}
      >
        <div
          ref={attachScroller}
          onScroll={handleScroll}
          role="group"
          aria-label={total > 1 ? `${tile.title} — ${total} photos, swipe to see more` : tile.title}
          className="flex h-full w-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain"
        >
          {slides.map((photo, i) => (
            <Slide
              key={i}
              href={href}
              tabIndex={href ? -1 : undefined}
              onClick={openTile}
              // snap-always (scroll-snap-stop: always) is what keeps a hard
              // fling to a single photo: without it, momentum travels past
              // several slides before the mandatory snap catches it, so a
              // flick could jump 2-3 photos and skip the variants between
              // them. The browser enforces the one-at-a-time rule natively —
              // no velocity maths, no fighting the scroller.
              className="h-full w-full shrink-0 snap-center snap-always"
              // Clones duplicate a real slide; only the real one should be
              // announced, or a screen reader hears the first and last photo
              // twice.
              aria-hidden={loop && (i === 0 || i === slides.length - 1) ? "true" : undefined}
            >
              <CroppableImage
                src={photo.url}
                sizes={IMAGE_SIZES.tile}
                lazy
                editable={isEditing}
                position={editing?.tileCrops[`${mode}:${tile.id}:${photo.url}`]}
                onPositionChange={(pos) =>
                  editing?.onTileCropChange(`${mode}:${tile.id}:${photo.url}`, pos)
                }
              />
            </Slide>
          ))}
        </div>

        {total > 1 && <CarouselDots total={total} index={index} />}

        {/* Never in edit mode — the crop handle lives in this same corner,
            and the seller needs that far more than a shopper control while
            they are framing photos. On a collection it opens the
            collection's page. */}
        {(mode === "products" || onOpen) && !isEditing && (
          <button
            type="button"
            aria-label={
              mode === "collections" && !onMenu ? `Open ${tile.title}` : `More about ${tile.title}`
            }
            aria-haspopup={onMenu ? "menu" : undefined}
            onClick={(e) => {
              e.stopPropagation();
              if (onMenu) onMenu(tile, e.currentTarget.getBoundingClientRect());
              else onOpen?.();
            }}
            className={`absolute bottom-2 right-2 flex h-[36px] w-[36px] items-center justify-center rounded-full text-white ${GLASS_RIM}`}
            style={glassClear}
          >
            <MoreHorizontal size={18} strokeWidth={2.5} />
          </button>
        )}
      </div>

      <div className={`flex items-end justify-between gap-1.5 ${plain ? "px-0.5" : ""}`}>
        <Caption
          href={href}
          type={href ? undefined : "button"}
          onClick={openTile}
          className="min-w-0 flex-1 text-left"
        >
          {/* Without the card the words carry the tile, so they're bigger,
              and the price is in the text colour and bold, like most shops. */}
          <p
            className={
              plain
                ? "line-clamp-2 text-[15px] font-medium leading-snug @3xl:text-[17px]"
                : "truncate text-[13px] font-medium @3xl:text-[15px]"
            }
            style={{ color: textColor }}
          >
            {tile.title}
          </p>
          {mode === "products" && tile.price != null && (
            <p
              className={
                plain
                  ? "mt-1 flex flex-wrap items-baseline gap-x-1.5 text-[15px] font-semibold @3xl:text-[17px]"
                  : "flex items-baseline gap-1 text-[11px] @3xl:text-[13px]"
              }
              style={{ color: plain ? textColor : mutedColor }}
            >
              <span>₦{tile.price.toLocaleString()}</span>
              {tile.compareAtPrice != null && tile.compareAtPrice > tile.price && (
                // No extra fade: the strikethrough already says "old price",
                // and opacity on top of the muted colour failed contrast on
                // every theme.
                <span
                  className={
                    plain ? "text-[13px] font-normal line-through" : "text-[10px] line-through"
                  }
                  style={plain ? { color: mutedColor } : undefined}
                >
                  ₦{tile.compareAtPrice.toLocaleString()}
                </span>
              )}
            </p>
          )}
        </Caption>
        {/* Which variant the photo on screen belongs to. Only drawn when there
            is more than one to move between, and coloured from the theme's own
            accent so it belongs to whichever storefront it is sitting in. */}
        {mode === "products" && tile.variantCount > 1 && (
          <span
            aria-label={`Variant ${variantNumber} of ${tile.variantCount}`}
            className="-me-0.5 flex h-[21px] w-[21px] shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums"
            style={{ background: accent, color: readableTextColor(accent) }}
          >
            {variantNumber}
          </span>
        )}
      </div>
    </div>
  );
}

// Shared, theme-agnostic building blocks for the full (phone-frame) storefront
// preview. Every theme's colors/copy/icons are passed in as props — this is
// what makes adding theme #6, #7, etc. later mostly a config exercise instead
// of another few hundred lines of bespoke JSX. Every block also accepts an
// optional `editing` prop (see edit-types.ts) that turns on its edit-mode
// affordances; when omitted, every block renders exactly as it did before
// edit mode existed.

function LogoModeSwitch({
  mode,
  onChange,
}: {
  mode: "image" | "text";
  onChange: (mode: "image" | "text") => void;
}) {
  const opt = (id: "image" | "text", Icon: typeof ImageIcon) => (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onChange(id)}
      aria-label={id === "image" ? "Image logo" : "Text logo"}
      aria-pressed={mode === id}
      className="flex h-10 w-10 items-center justify-center rounded-full"
      style={{
        background: mode === id ? "rgba(255,255,255,0.25)" : "transparent",
        color: mode === id ? "#fff" : "rgba(255,255,255,0.6)",
      }}
    >
      <Icon size={17} />
    </button>
  );
  return (
    // A dark pill on every theme, light or dark — it's edit chrome, not part
    // of the storefront, so it reads the same wherever it lands.
    <div className="mt-2.5 flex w-fit items-center gap-1 rounded-full bg-neutral-900/85 p-1 backdrop-blur-md">
      {opt("image", ImageIcon)}
      {opt("text", TypeIcon)}
    </div>
  );
}

export function PhoneHeader({
  mutedColor,
  brandInitial,
  defaultLogoText,
  ink,
  editing,
}: {
  mutedColor: string;
  /** Placeholder for the seller's uploaded logo — a neutral frosted chip so it
   * reads over any hero photo without us guessing the logo's own background. */
  brandInitial: string;
  /** Full brand name used when the seller picks a text logo instead of an image. */
  defaultLogoText: string;
  /** The theme's own text colour, as hex. The header sits on the plain page
   * ground above the slideshow, not over a photo — so on a pale theme the
   * white-on-smoke chip came out around 1.9:1. A dark ink means a light
   * ground, and the chip takes the ink instead. Omitted: the dark chip. */
  ink?: string;
  editing?: ThemeEditingProps;
}) {
  // Only the real storefront's icons do anything; in the editor and theme
  // previews they're decoration.
  const live = useContext(LiveCtx) && !editing?.isEditing;
  const search = useContext(StorefrontSearchContext);
  const storeHandle = useStoreHandle(useContext(StorefrontStoreIdContext));
  const [searchOpen, setSearchOpen] = useState(false);
  useOverlayHistory(live && searchOpen, () => {
    setSearchOpen(false);
    search?.setQuery("");
  });
  // Tapping the logo in edit mode opens LogoEditor on the current logo (or
  // empty, for a store with none): reframe it, or Change photo from inside.
  // Never straight to the gallery.
  const [logoEditor, setLogoEditor] = useState<{ file: File | null } | null>(null);
  async function openLogoEditor() {
    if (!logo) return setLogoEditor({ file: null });
    try {
      // The CDN sends Access-Control-Allow-Origin: *, so the picture comes
      // back as a blob the editor can draw and export.
      const blob = await (await fetch(logo)).blob();
      setLogoEditor({ file: new File([blob], "logo", { type: blob.type }) });
    } catch {
      setLogoEditor({ file: null });
    }
  }
  const { banner: lockedBanner, showLocked } = useLockedBanner();
  const navigate = useStorefrontNavigate();
  // Stuck: the page has scrolled past the header's own spot, so it now sits
  // over the photos and products and needs a ground of its own. At the top it
  // stays clear, over the theme's own hero background.
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const logo = editing?.logoImage;
  const logoMode = editing?.logoMode ?? "image";
  const lightGround = ink != null && isDark(ink);
  const chipStyle: CSSProperties | undefined = lightGround
    ? { background: alpha(ink, 0.06), borderColor: alpha(ink, 0.14), color: ink }
    : undefined;
  const chipClass = lightGround
    ? "border"
    : "border border-white/15 bg-black/25 text-white backdrop-blur-md";

  // Shrink-to-fit with a cap, same shape as imageChip's own min-w-10 below —
  // not a stretch-to-fill box. A short brand name doesn't sit in an oversized
  // pill, and a long one truncates with an ellipsis instead of pushing the
  // pill toward the icon row. overflow-hidden is a height ceiling imageChip
  // gets for free from its fixed h-7 w-7 image, which this branch doesn't
  // have on its own — EditableText's edit-mode <input> computes its own
  // height in JS rather than being pinned by a class, so nothing stopped it
  // from rendering taller than this pill.
  const textLogo = (
    <div
      className={`flex h-10 w-fit max-w-[220px] items-center overflow-hidden rounded-xl px-3 ${chipClass}`}
      style={chipStyle}
    >
      <ThemeText
        editing={editing}
        field="logoText"
        defaultValue={defaultLogoText}
        as="span"
        className="truncate text-[16px] font-bold"
      />
    </div>
  );

  // 56px tall with a 44px image (was 40 / 28 -- too small to read a real
  // logo). object-contain with a width cap rather than a cropped square, so
  // a wide wordmark shows whole instead of losing its ends.
  // A logo is shown as-is, no chip around it: LogoEditor bakes its frame
  // (shape, corners, background) into the picture. The chip is only the
  // placeholder for a store with no logo yet.
  const imageChip = (
    <div
      className={
        logo
          ? "relative flex h-14 items-center"
          : `relative flex h-14 min-w-14 items-center justify-center rounded-2xl px-1.5 ${chipClass}`
      }
      style={logo ? undefined : chipStyle}
    >
      {logo ? (
        <img src={logo} alt="" className="h-12 w-auto max-w-[200px] object-contain" />
      ) : (
        <span className="px-2 text-[20px] font-bold">{brandInitial}</span>
      )}
      {editing?.isEditing && (
        <span className="absolute -bottom-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-black shadow ring-1 ring-black/10">
          <Camera size={11} strokeWidth={2.5} />
        </span>
      )}
    </div>
  );

  return (
    <>
      {logoEditor && (
        <LogoEditor
          file={logoEditor.file}
          onCancel={() => setLogoEditor(null)}
          onDone={(framed) => {
            setLogoEditor(null);
            editing?.onLogoChange(framed);
          }}
        />
      )}
      {/* Every width now: the desktop top bar is switched off (Diadem prefers
          the phone layout, the glass pill at the bottom just wider), so the
          logo and icons stay here. On a wide storefront they sit in the same
          centred 1240px column as the rest of the page. */}
      <div ref={sentinelRef} aria-hidden="true" className="h-0" />
      {/* Sticks to the top of the screen while the store scrolls under it:
          frosted in the theme's own light or dark once it's over content. */}
      <div
        className={`sticky top-0 z-30 transition-[background-color,box-shadow,backdrop-filter] duration-300 ${
          stuck ? "backdrop-blur-xl" : ""
        }`}
        style={
          stuck
            ? {
                background: lightGround ? "rgba(255,255,255,0.72)" : "rgba(10,10,12,0.55)",
                boxShadow: lightGround
                  ? "0 1px 0 rgba(0,0,0,0.06), 0 8px 24px -16px rgba(0,0,0,0.25)"
                  : "0 1px 0 rgba(255,255,255,0.08), 0 8px 24px -16px rgba(0,0,0,0.6)",
              }
            : undefined
        }
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 @3xl:mx-auto @3xl:max-w-[1240px] @3xl:px-8">
          <div className="min-w-0">
            {logoMode === "text" ? (
              textLogo
            ) : editing?.isEditing ? (
              <button
                type="button"
                aria-label="Edit store logo"
                onClick={() => void openLogoEditor()}
                className="cursor-pointer text-left"
              >
                {imageChip}
              </button>
            ) : (
              imageChip
            )}
            {editing?.isEditing && (
              <LogoModeSwitch mode={logoMode} onChange={(m) => editing.onLogoModeChange(m)} />
            )}
          </div>
          <div
            // Centred on the logo beside it: (56 - 24) / 2 for the image chip,
            // (40 - 24) / 2 for the text one.
            className={`flex shrink-0 items-center gap-5 ${logoMode === "text" ? "pt-2" : "pt-4"}`}
            style={{ color: ink ? alpha(ink, isDark(ink) ? 0.88 : 1) : mutedColor }}
          >
            {live ? (
              <>
                <button
                  type="button"
                  aria-label="Search products"
                  onClick={() => {
                    setSearchOpen((v) => !v);
                    if (searchOpen) search?.setQuery("");
                  }}
                  className="active:scale-90 transition-transform duration-150"
                >
                  {/* Filled while the search bar is open: a state shown by shape, not
                    colour, so it reads on every theme. */}
                  <Search size={24} strokeWidth={2} fill={searchOpen ? "currentColor" : "none"} />
                </button>
                <button
                  type="button"
                  aria-label="Cart"
                  onClick={() => void navigate({ to: "/cart", replace: onOverlayEntry() })}
                  className="active:scale-90 transition-transform duration-150"
                >
                  <ShoppingBag size={24} strokeWidth={2} />
                </button>
                <button
                  type="button"
                  aria-label="Share"
                  onClick={() => {
                    void navigator.share?.({ url: shareableStoreUrl(storeHandle) }).catch(() => {});
                  }}
                  className="active:scale-90 transition-transform duration-150"
                >
                  <Share2 size={24} strokeWidth={2} />
                </button>
              </>
            ) : (
              <>
                <Search size={24} strokeWidth={2} />
                <ShoppingBag size={24} strokeWidth={2} />
                <Share2 size={24} strokeWidth={2} />
              </>
            )}
          </div>
          {lockedBanner}
        </div>
        {live && searchOpen && (
          <div className="px-4 pb-3 @3xl:mx-auto @3xl:max-w-[1240px] @3xl:px-8">
            <div
              className="flex h-11 items-center gap-2 rounded-xl border px-3"
              style={{ borderColor: mutedColor, color: ink ?? "#fff" }}
            >
              <Search size={18} strokeWidth={2} style={{ color: mutedColor }} />
              <input
                autoFocus
                value={search?.query ?? ""}
                onChange={(e) => search?.setQuery(e.target.value)}
                placeholder="Search this store"
                aria-label="Search this store"
                className="min-w-0 flex-1 bg-transparent text-[16px] outline-none"
                style={{ color: ink ?? "#fff" }}
              />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// The frame every slide crops into until the seller resizes it. Tall
// portrait (4:5) because sellers' storefront photos read as tall/editorial
// far more often than wide.
//
// It is deliberately a CONSTANT and not each slide's own natural ratio. The
// frame used to size itself to whichever photo was showing, so the whole
// storefront grew and shrank as the slideshow advanced and every block below
// the hero shifted with it. A slideshow is one window onto a set of photos,
// not a box that remeasures itself per photo: the frame holds still and the
// photos crop into it (object-cover in CroppableImage), which is also what
// makes per-slide repositioning mean anything.
const DEFAULT_ASPECT_RATIO = 4 / 5;

// How far the resize handle can push the crop frame: from a tall 1:2 banner
// down to a short, almost-landscape 1.91:1 one. Wide enough for real
// creative range, tight enough that the frame can't collapse to a sliver.
const MIN_SLIDESHOW_ASPECT = 0.5;
const MAX_SLIDESHOW_ASPECT = 1.91;

/** An editable hero line while editing: a tinted box with a clearly
 *  readable placeholder, so "Add a headline" reads as something to tap. No
 *  dashed outline (Diadem, 2026-12-09: the box is visible enough without it);
 *  the border stays, transparent, so the box keeps its size. */
const HERO_FIELD_BOX =
  "rounded-2xl border-2 border-transparent bg-[#2151f5]/10 px-4 py-3 [&_input::placeholder]:opacity-85 [&_textarea::placeholder]:opacity-85";
/** Over the floating cards: a dark, blurred backdrop so the box and its
 *  placeholder read on any photo the ring turns behind it. */
const HERO_FIELD_OVER_PHOTO = "bg-black/50 backdrop-blur-md";

/** Floating cards / Slideshow: the seller's pick for the hero, in edit mode
 *  only. Floating cards are the default; the slideshow is the option. */
function DesktopHeroToggle({
  editing,
  className = "",
}: {
  editing?: ThemeEditingProps;
  className?: string;
}) {
  const onChange = editing?.onDesktopHeroChange;
  if (!editing?.isEditing || !onChange) return null;
  return (
    <div
      role="radiogroup"
      aria-label="Hero style"
      className={`z-10 flex items-center gap-1 rounded-full bg-black/70 p-1 text-white ring-1 ring-white/15 backdrop-blur ${className}`}
    >
      {(
        [
          ["cards", GalleryHorizontal, "Floating cards"],
          ["banner", RectangleHorizontal, "Slideshow"],
        ] as const
      ).map(([value, Icon, label]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={editing.desktopHero === value}
          onClick={() => onChange(value)}
          className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold transition-colors ${
            editing.desktopHero === value
              ? "bg-white text-neutral-900"
              : "text-white/70 hover:text-white"
          }`}
        >
          <Icon size={15} />
          {label}
        </button>
      ))}
    </div>
  );
}

/** The desktop hero as a row of floating portrait cards: every photo whole,
 *  at the seller's own frame shape, instead of one wide banner that crops a
 *  standing model to a band across her middle.
 *
 *  Live, the cards turn in a ring: they stand around a circle facing out and
 *  the circle rotates, the front card at full size and the rest going round
 *  behind it. It never pauses live; in edit mode it turns too and holds
 *  while the pointer is on a card (to crop or remove it); under reduced motion or with one photo it's a
 *  still, scrollable row with arrows instead. */
function DesktopHeroCards({
  images,
  ratio,
  ink,
  editing,
  onAddPhotos,
}: {
  images: string[];
  ratio: number;
  ink?: string;
  editing?: ThemeEditingProps;
  onAddPhotos: () => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [edges, setEdges] = useState({ start: true, end: false });
  const isEditing = editing?.isEditing ?? false;
  const hasHeadline = !!(editing?.text?.overlayLine1 || editing?.text?.overlayLine2);
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    setReduced(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);
  // Turning in edit mode too, so the seller sees the ring as they build it;
  // hovering holds it still to crop or remove a card.
  const moving = !reduced && images.length > 1;
  // The ring wants at least seven cards to read as a circle, so a short set
  // of photos goes round more than once.
  const ringCards = images.length
    ? Array.from({ length: Math.max(7, images.length) }, (_, i) => images[i % images.length])
    : [];
  // Radius, in card heights: the circle whose sides are the cards' widths,
  // plus room between them.
  const ringRadius = ringCards.length
    ? ((ratio * 0.5) / Math.tan(Math.PI / ringCards.length)) * 1.16
    : 0;

  const step = (dir: 1 | -1) => {
    const el = stripRef.current;
    const card = el?.querySelector<HTMLElement>("[data-hero-card]");
    if (!el || !card) return;
    el.scrollBy({ left: dir * (card.offsetWidth + 20), behavior: "smooth" });
  };

  const readEdges = () => {
    const el = stripRef.current;
    if (!el) return;
    const start = el.scrollLeft <= 4;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
    setEdges((e) => (e.start === start && e.end === end ? e : { start, end }));
  };

  // On every size change too: the strip can mount at zero width (switching
  // the preview from Phone to Desktop), and edges read then say "at the end",
  // which left the Next arrow disabled for good.
  useEffect(() => {
    readEdges();
    const el = stripRef.current;
    if (!el) return;
    const ro = new ResizeObserver(readEdges);
    ro.observe(el);
    return () => ro.disconnect();
  }, [images.length]);

  const arrow = (dir: 1 | -1) => (
    <button
      type="button"
      aria-label={dir === 1 ? "Next photos" : "Previous photos"}
      onClick={() => step(dir)}
      disabled={dir === 1 ? edges.end : edges.start}
      className={`absolute top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-neutral-900 shadow-lg ring-1 ring-black/5 backdrop-blur transition-opacity duration-200 disabled:pointer-events-none disabled:opacity-0 ${
        dir === 1 ? "right-5" : "left-5"
      } ${hovered ? "opacity-100" : "opacity-0"}`}
    >
      {dir === 1 ? <ChevronRight size={20} /> : <ChevronLeft size={20} />}
    </button>
  );

  return (
    <div
      className="relative pt-5 pb-2 @3xl:pt-8 @3xl:pb-4"
      style={ink ? { color: ink } : undefined}
    >
      {/* Nothing to show above a turning ring for a visitor: the headline is
          over it. */}
      {(isEditing || (!moving && hasHeadline)) && (
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3 px-5 @3xl:mb-6 @3xl:gap-6 @3xl:px-12">
          {/* With the ring turning, the headline sits over its front instead
            (below), live and while editing; here it heads the still row. */}
          {!moving && (hasHeadline || isEditing) && (
            <div
              className={`min-w-0 max-w-[760px] ${isEditing ? "flex w-full flex-col gap-2.5" : ""}`}
            >
              <div className={isEditing ? HERO_FIELD_BOX : undefined}>
                <ThemeText
                  editing={editing}
                  field="overlayLine1"
                  placeholder={isEditing ? "Add a headline" : undefined}
                  as="p"
                  className="font-display text-[32px] uppercase leading-[0.92] @3xl:text-[56px]"
                />
              </div>
              <div className={isEditing ? HERO_FIELD_BOX : undefined}>
                <ThemeText
                  editing={editing}
                  field="overlayLine2"
                  placeholder={isEditing ? "Add a tagline" : undefined}
                  as="p"
                  className={`text-[14px] font-medium @3xl:text-[18px] ${isEditing ? "" : "mt-2 opacity-70"}`}
                />
              </div>
            </div>
          )}
          <DesktopHeroToggle editing={editing} className="ml-auto shrink-0" />
        </div>
      )}

      {moving && isEditing && images.length < MAX_SLIDESHOW_IMAGES && (
        <div className="-mb-2 flex justify-center px-5">
          <button
            type="button"
            onClick={onAddPhotos}
            className="flex h-10 items-center gap-2 rounded-full border border-dashed border-current px-4 text-[13px] font-medium opacity-60 transition-opacity hover:opacity-90"
          >
            <Plus size={16} />
            Add photos
          </button>
        </div>
      )}
      {moving ? (
        // A ring: the cards stand around a circle facing out, and the circle
        // turns. --h is the card height; the card width and the ring's radius
        // are both multiples of it, so the ring scales as one piece.
        <div
          className="oak-hero-ringwrap relative overflow-hidden py-8 [--h:340px] @3xl:py-10 @3xl:[--h:min(600px,64vh)]"
          style={{ perspective: "2400px" }}
          // Live it never stops (a pause under a resting cursor read as the
          // ring stalling at random); editing, it holds while the pointer is
          // on a card, so the card can be cropped or removed.
          data-editing={isEditing || undefined}
        >
          <style>{HERO_CARD_MOTION_CSS}</style>
          {(hasHeadline || isEditing) && (
            // Layered over the front of the ring like a magazine cover: white
            // with a soft shadow so it reads over any photo. Lets pointer
            // events through to the cards except on the text itself. While
            // editing, each line is in its own blue box on a dark backdrop, in
            // front of the cards: bare, the empty "Add a headline" was faint
            // text the turning cards hid (2026-12-06), and moved above the
            // ring it no longer showed where it lands (Diadem, 2026-12-07).
            <div
              className={`pointer-events-none absolute inset-x-0 bottom-14 z-30 flex flex-col items-center px-6 text-center text-white [text-shadow:0_2px_18px_rgba(0,0,0,0.55)] @3xl:bottom-20 ${isEditing ? "gap-2.5" : ""}`}
            >
              <div
                className={`pointer-events-auto w-full max-w-[900px] ${isEditing ? `${HERO_FIELD_BOX} ${HERO_FIELD_OVER_PHOTO}` : ""}`}
              >
                <ThemeText
                  editing={editing}
                  field="overlayLine1"
                  placeholder={isEditing ? "Add a headline" : undefined}
                  as="p"
                  className="font-display text-[40px] uppercase leading-[0.9] @3xl:text-[96px]"
                />
              </div>
              <div
                className={`pointer-events-auto w-full max-w-[600px] ${isEditing ? `${HERO_FIELD_BOX} ${HERO_FIELD_OVER_PHOTO}` : "mt-2 @3xl:mt-3"}`}
              >
                <ThemeText
                  editing={editing}
                  field="overlayLine2"
                  placeholder={isEditing ? "Add a tagline" : undefined}
                  as="p"
                  className="text-[14px] font-medium text-white/90 @3xl:text-[20px]"
                />
              </div>
            </div>
          )}
          <div
            className="relative mx-auto"
            style={{
              width: `calc(var(--h) * ${ratio})`,
              height: "var(--h)",
              transformStyle: "preserve-3d",
              // Back by one radius, so the card at the front sits at its own
              // size and the rest go round behind it.
              transform: `translateZ(calc(var(--h) * ${-ringRadius}))`,
            }}
          >
            <div
              className="oak-hero-ring absolute inset-0"
              style={{
                transformStyle: "preserve-3d",
                animationDuration: `${ringCards.length * 4.5}s`,
              }}
            >
              {ringCards.map((src, i) => (
                <div
                  key={i}
                  aria-hidden={i >= images.length || undefined}
                  className="absolute inset-0 overflow-hidden rounded-[22px] shadow-[0_30px_60px_-24px_rgba(0,0,0,0.55)] @3xl:rounded-[28px]"
                  style={{
                    transform: `rotateY(${(i * 360) / ringCards.length}deg) translateZ(calc(var(--h) * ${ringRadius}))`,
                    backfaceVisibility: "hidden",
                  }}
                >
                  <CroppableImage
                    src={src}
                    sizes={IMAGE_SIZES.heroCard}
                    editable={isEditing}
                    position={editing?.slideshowCrops[src]}
                    onPositionChange={(pos) => editing?.onSlideshowCropChange(src, pos)}
                  />
                  {isEditing && (
                    <button
                      type="button"
                      aria-label="Remove photo"
                      // A repeated card removes the photo it repeats.
                      onClick={() => editing?.onRemoveSlideshowImage(i % images.length)}
                      className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white/85 ring-1 ring-white/15 hover:bg-black/80 hover:text-white"
                    >
                      <Minus size={15} strokeWidth={2.5} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div
          className="relative"
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          {arrow(-1)}
          <div
            ref={stripRef}
            onScroll={readEdges}
            className="flex snap-x snap-mandatory items-start gap-4 overflow-x-auto scroll-px-5 px-5 pt-2 pb-10 @3xl:gap-5 @3xl:scroll-px-12 @3xl:px-12 @3xl:pb-12 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {images.map((src, i) => (
              <div
                key={src}
                data-hero-card
                className={`group/card relative h-[min(380px,52vh)] shrink-0 snap-start overflow-hidden rounded-[22px] @3xl:h-[min(640px,70vh)] @3xl:rounded-[28px] shadow-[0_28px_60px_-24px_rgba(0,0,0,0.5)] transition-transform duration-500 ease-out hover:-translate-y-1.5 ${
                  i % 2 ? "mt-10" : ""
                }`}
                style={{ aspectRatio: ratio }}
              >
                <CroppableImage
                  src={src}
                  sizes={IMAGE_SIZES.heroCard}
                  priority={i === 0}
                  editable={isEditing}
                  position={editing?.slideshowCrops[src]}
                  onPositionChange={(pos) => editing?.onSlideshowCropChange(src, pos)}
                />
                {isEditing && (
                  <button
                    type="button"
                    aria-label="Remove photo"
                    onClick={() => editing?.onRemoveSlideshowImage(i)}
                    className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white/85 ring-1 ring-white/15 hover:bg-black/80 hover:text-white"
                  >
                    <Minus size={15} strokeWidth={2.5} />
                  </button>
                )}
              </div>
            ))}
            {isEditing && images.length < MAX_SLIDESHOW_IMAGES && (
              <button
                type="button"
                onClick={onAddPhotos}
                className={`flex h-[min(380px,52vh)] shrink-0 snap-start flex-col @3xl:h-[min(640px,70vh)] items-center justify-center gap-2 rounded-[28px] border-2 border-dashed border-current px-6 text-center opacity-50 transition-opacity hover:opacity-80 ${
                  images.length % 2 ? "mt-10" : ""
                }`}
                style={{ aspectRatio: ratio }}
              >
                <Plus size={24} />
                <span className="text-[14px] font-medium">Add photos</span>
              </button>
            )}
          </div>
          {arrow(1)}
        </div>
      )}
    </div>
  );
}

const HERO_CARD_MOTION_CSS = `
@keyframes oakHeroRing { from { transform: rotateY(0deg); } to { transform: rotateY(-360deg); } }
.oak-hero-ring { animation: oakHeroRing linear infinite; will-change: transform; }
.oak-hero-ringwrap[data-editing] .oak-hero-ring:has(> div:hover) { animation-play-state: paused; }
`;

/** While the live storefront's search bar has text, the slideshow steps
 *  aside so the filtered products sit right under the search bar. */
export function HeroSlideshow(props: Parameters<typeof HeroSlideshowInner>[0]) {
  const searching = !!useContext(StorefrontSearchContext)?.query.trim();
  return searching ? null : <HeroSlideshowInner {...props} />;
}

function HeroSlideshowInner({
  images,
  intervalMs = 3200,
  ink,
  editing,
}: {
  images: string[];
  intervalMs?: number;
  /** The theme's text colour, for the empty-slideshow placeholder — the one
   * part of this block drawn on the page ground rather than over a photo.
   * White-on-near-white there hid the only way back to adding photos. */
  ink?: string;
  editing?: ThemeEditingProps;
}) {
  const [index, setIndex] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cropBoxRef = useRef<HTMLDivElement>(null);
  const resizeDragRef = useRef<{
    startY: number;
    startHeight: number;
    width: number;
    current: number;
    moved: boolean;
  } | null>(null);
  const isEditing = editing?.isEditing ?? false;

  useEffect(() => {
    if (images.length < 2 || isEditing) return;
    const id = setInterval(() => {
      setIndex((i) => (i + 1) % images.length);
    }, intervalMs);
    return () => clearInterval(id);
  }, [images.length, intervalMs, isEditing]);

  useEffect(() => {
    if (index >= images.length) setIndex(0);
  }, [images.length, index]);

  function handleFiles(e: ChangeEvent<HTMLInputElement>) {
    if (e.target.files?.length) editing?.onAddSlideshowImages(e.target.files);
    e.target.value = "";
  }

  // The seller's pick: floating cards unless they chose the slideshow. A
  // preview with no settings at all (the theme picker's cards) gets the cards.
  const cards = editing?.desktopHero !== "banner";

  // Cards draw their own empty state (the "Add photos" card, with the
  // headline fields and the style toggle still there).
  if (images.length === 0 && cards) {
    if (!isEditing) return null;
    return (
      <>
        <DesktopHeroCards
          images={images}
          ratio={editing?.slideshowAspectRatio ?? DEFAULT_ASPECT_RATIO}
          ink={ink}
          editing={editing}
          onAddPhotos={() => fileInputRef.current?.click()}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={handleFiles}
        />
      </>
    );
  }

  if (images.length === 0) {
    if (!isEditing) return null;
    return (
      <div className="mx-4 mt-3 flex flex-col items-start gap-2">
        <DesktopHeroToggle editing={editing} />
        <label
          className="flex aspect-[4/5] w-full cursor-pointer @3xl:aspect-auto @3xl:h-[320px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-6 text-center"
          style={{
            color: ink ? alpha(ink, 0.65) : "rgba(255,255,255,0.6)",
            borderColor: ink ? alpha(ink, 0.3) : "rgba(255,255,255,0.3)",
          }}
        >
          <Plus size={22} />
          <span className="text-[13px] font-medium leading-snug">
            Add photos of your models wearing your best pieces
          </span>
          <input type="file" accept="image/*" multiple className="hidden" onChange={handleFiles} />
        </label>
      </div>
    );
  }

  // One frame for every slide, whatever shape the photos are: the seller's
  // own if they have dragged the handle, otherwise the constant above.
  const activeRatio = editing?.slideshowAspectRatio ?? DEFAULT_ASPECT_RATIO;

  // Drag the handle below the frame to resize it, Instagram-crop-style — the
  // frame's own ratio changes (not the photo), so this stacks with per-slide
  // repositioning: resize picks how much shows, drag-on-photo picks which
  // part. Live-updates for a smooth drag, commits once on release so undo
  // gets one history entry per resize, not one per pointermove.
  function handleResizeStart(e: ReactPointerEvent<HTMLElement>) {
    if (!isEditing || !editing?.onSlideshowAspectRatioChange) return;
    e.stopPropagation();
    const rect = cropBoxRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeDragRef.current = {
      startY: e.clientY,
      startHeight: rect.height,
      width: rect.width,
      current: activeRatio,
      moved: false,
    };
  }

  function handleResizeMove(e: ReactPointerEvent<HTMLElement>) {
    const drag = resizeDragRef.current;
    if (!drag) return;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dy) > 3) drag.moved = true;
    const newHeight = Math.max(40, drag.startHeight + dy);
    const next = clamp(drag.width / newHeight, MIN_SLIDESHOW_ASPECT, MAX_SLIDESHOW_ASPECT);
    drag.current = next;
    // Same reason as CroppableImage's drag: written to the node directly so a
    // resize is one DOM write per frame instead of a re-render of every slide
    // per frame. The commit on release is the only render.
    if (cropBoxRef.current) cropBoxRef.current.style.aspectRatio = String(next);
  }

  function endResize(commit: boolean) {
    const drag = resizeDragRef.current;
    resizeDragRef.current = null;
    if (!drag) return;
    if (commit && drag.moved) {
      editing?.onSlideshowAspectRatioChange(drag.current);
    } else if (cropBoxRef.current) {
      cropBoxRef.current.style.aspectRatio = String(activeRatio);
    }
  }

  return (
    <>
      {cards && (
        <DesktopHeroCards
          images={images}
          ratio={activeRatio}
          ink={ink}
          editing={editing}
          onAddPhotos={() => fileInputRef.current?.click()}
        />
      )}
      <div className={`relative w-full ${cards ? "hidden" : ""}`}>
        <div
          ref={cropBoxRef}
          // @3xl: a tall banner (4:3, filling the screen under the sticky header, up to 900px) instead of
          // the phone's tall 4:5 frame, which at laptop width would be a page
          // tall. The trailing ! beats the seller's inline aspect-ratio; photos
          // are object-cover, so they re-crop into it.
          className="relative w-full overflow-hidden @3xl:aspect-[4/3]! @3xl:max-h-[min(900px,calc(100vh-88px))]"
          style={{ aspectRatio: activeRatio }}
        >
          <div
            className="flex h-full transition-transform duration-700 ease-out"
            style={{
              width: `${images.length * 100}%`,
              transform: `translateX(-${index * (100 / images.length)}%)`,
            }}
          >
            {images.map((src, i) => (
              <div
                key={src}
                className="h-full shrink-0"
                style={{ width: `${100 / images.length}%` }}
              >
                <CroppableImage
                  src={src}
                  sizes={IMAGE_SIZES.hero}
                  priority={i === 0}
                  editable={isEditing}
                  position={editing?.slideshowCrops[src]}
                  onPositionChange={(pos) => editing?.onSlideshowCropChange(src, pos)}
                />
              </div>
            ))}
          </div>

          <DesktopHeroToggle editing={editing} className="absolute left-3 top-3" />
          {isEditing && (
            <button
              type="button"
              aria-label="Remove the slideshow"
              onClick={() => editing?.onClearSlideshow()}
              className="absolute right-2.5 top-2.5 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white/85 ring-1 ring-white/15 before:absolute before:-inset-1.5 before:content-[''] hover:bg-black/80 hover:text-white"
            >
              <Minus size={15} strokeWidth={2.5} />
            </button>
          )}

          {/* @3xl: headline bottom-left over a soft scrim and much larger, the
            way a shop's banner reads on a laptop. The scrim only exists when
            the seller has written something to sit on it. */}
          <div
            className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 px-6 text-center [text-shadow:0_2px_10px_rgba(0,0,0,0.6)] @3xl:items-start @3xl:justify-end @3xl:gap-2 @3xl:px-12 @3xl:pb-12 @3xl:text-left ${
              editing?.text?.overlayLine1 || editing?.text?.overlayLine2
                ? "@3xl:bg-gradient-to-t @3xl:from-black/45 @3xl:via-transparent @3xl:to-transparent"
                : ""
            }`}
          >
            <div className="pointer-events-auto w-full">
              <ThemeText
                editing={editing}
                field="overlayLine1"
                placeholder={isEditing ? "Add a headline" : undefined}
                as="p"
                className="text-[30px] font-display uppercase leading-[0.9] text-white @3xl:max-w-[760px] @3xl:text-[64px]"
              />
            </div>
            <div className="pointer-events-auto w-full">
              <ThemeText
                editing={editing}
                field="overlayLine2"
                placeholder={isEditing ? "Add a tagline" : undefined}
                as="p"
                className="text-[13px] font-medium text-white/85 @3xl:text-[19px]"
              />
            </div>
          </div>

          {!isEditing && images.length > 1 && (
            <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1">
              {images.map((_, i) => (
                <span
                  key={i}
                  className="h-1 rounded-full transition-all"
                  style={{
                    width: i === index ? 12 : 4,
                    background: i === index ? "#fff" : "rgba(255,255,255,0.5)",
                  }}
                />
              ))}
            </div>
          )}

          {isEditing && (
            // pointer-events-none on the wrapper, re-enabled on each real
            // target: this strip's own empty gradient background used to sit
            // on top of (and swallow every pointerdown aimed at) the crop
            // handle in the corner below it, since it paints after the slide
            // layer and spans full width right down to the bottom edge. Any
            // new interactive child added to this strip needs its own
            // pointer-events-auto, or it silently receives no clicks/taps.
            // pr-14 reserves space the scrollable thumbnails/add-button can
            // never reach, clear of the handle's own bottom-1 right-1 36px
            // box — without it, scrolling to the last photo (once there are
            // enough to need scrolling) parks a real, pointer-events-auto
            // thumbnail directly on top of the handle again.
            // Thumbnails are 44px and spaced 12px apart so a thumb lands on
            // the one it meant; each remove dot is small to look at but has a
            // ~36px hit area. Tapping a thumbnail shows that slide — autoplay is
            // off in edit mode, so this is the only way to reach slide 2+ to
            // reposition or pinch it.
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-3 overflow-x-auto bg-gradient-to-t from-black/70 to-transparent pl-3 pr-14 pb-2.5 pt-7">
              {images.map((src, i) => (
                <div key={src} className="pointer-events-auto relative shrink-0">
                  <button
                    type="button"
                    aria-label={`Show photo ${i + 1}`}
                    aria-pressed={i === index}
                    onClick={() => setIndex(i)}
                    className="block"
                  >
                    <img
                      src={src}
                      alt=""
                      className={`h-11 w-11 rounded-lg object-cover transition-shadow ${
                        i === index ? "ring-2 ring-white" : "ring-1 ring-white/30"
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    aria-label="Remove photo"
                    onClick={() => editing?.onRemoveSlideshowImage(i)}
                    className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/85 text-white ring-1 ring-white/25 before:absolute before:-inset-2 before:content-['']"
                  >
                    <Minus size={11} strokeWidth={2.5} />
                  </button>
                </div>
              ))}
              {images.length < MAX_SLIDESHOW_IMAGES && (
                <button
                  type="button"
                  aria-label="Add photos"
                  onClick={() => fileInputRef.current?.click()}
                  className="pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-white/50 text-white/80"
                >
                  <Plus size={18} />
                </button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handleFiles}
              />
            </div>
          )}
        </div>

        {isEditing && editing?.onSlideshowAspectRatioChange && (
          <div
            role="slider"
            aria-label="Resize the slideshow frame"
            aria-valuenow={Math.round(activeRatio * 100)}
            aria-valuemin={Math.round(MIN_SLIDESHOW_ASPECT * 100)}
            aria-valuemax={Math.round(MAX_SLIDESHOW_ASPECT * 100)}
            tabIndex={0}
            // The row itself lets taps through (pointer-events-none); only the
            // pill grabs. A full-width grab strip overlapping the frame's
            // bottom edge swallowed taps meant for the thumbnails, the "+" and
            // the reposition handle right above it.
            className="pointer-events-none relative z-20 -mt-4 flex h-11 items-center justify-center @3xl:hidden"
          >
            <span
              onPointerDown={handleResizeStart}
              onPointerMove={handleResizeMove}
              onPointerUp={() => endResize(true)}
              onPointerCancel={() => endResize(false)}
              className="pointer-events-auto relative flex h-8 w-16 cursor-ns-resize touch-none items-center justify-center rounded-full bg-neutral-900 text-white shadow-lg ring-1 ring-white/15 before:absolute before:-inset-x-3 before:-bottom-2 before:top-0 before:content-['']"
            >
              <GripHorizontal size={22} />
            </span>
          </div>
        )}
      </div>
    </>
  );
}

// The one "remove this block" control, shared by every removable block. It
// was a bare 12px glyph at 60% opacity, tinted from the theme — a ~20px
// target, faint on half the palettes, and sitting on top of the block's own
// content (the stats text field, the footer's chevron). Now: a solid dark
// disc on the block's corner, the same language as the remove dots on text
// and photos, 28px to see and ~44px to hit.
function BlockRemoveButton({
  onClick,
  className = "",
}: {
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label="Remove this block"
      onClick={onClick}
      className={`absolute z-10 flex h-7 w-7 items-center justify-center rounded-full bg-neutral-900/85 text-white shadow ring-1 ring-white/20 before:absolute before:-inset-2 before:content-[''] ${className}`}
    >
      <Minus size={14} strokeWidth={2.5} />
    </button>
  );
}

// The number is the store's real follower count and is NOT editable — a
// hardcoded "2.7K+" on a store with no followers is a fabricated credential,
// the same objection that took the star rating out of this block. The words
// around it stay the seller's, and stay per-theme: one storefront says
// "followers love this store", another "in the atelier".
export function StatsRow({
  clusterColors,
  followersLabel,
  cardBg,
  mutedColor,
  storeId,
  editing,
}: {
  clusterColors: [string, string, string];
  /** Wording only, no number — see the note above. */
  followersLabel: string;
  cardBg: string;
  mutedColor: string;
  storeId: string | null;
  editing?: ThemeEditingProps;
}) {
  const { followers } = useStoreCommunityCounts(storeId);
  return (
    // pr-14 in edit mode keeps the text field clear of the remove button.
    <div
      className={`relative mt-4 flex items-center gap-2 px-4 ${editing?.isEditing ? "pr-14" : ""}`}
    >
      {editing?.isEditing && (
        <BlockRemoveButton
          onClick={() => editing.onRemoveBlock("stats")}
          className="right-4 top-1/2 -translate-y-1/2"
        />
      )}
      <div className="flex -space-x-2">
        {clusterColors.map((c, i) => (
          <div
            key={i}
            className="h-7 w-7 rounded-full border-2"
            style={{ background: c, borderColor: cardBg }}
          />
        ))}
      </div>
      {/* A div, not a p: in edit mode ThemeText renders an input plus the
          fixed-position font picker, and a div inside a p is invalid. */}
      <div
        className="flex min-w-0 max-w-[260px] items-baseline gap-1 text-[12px] leading-tight"
        style={{ color: mutedColor }}
      >
        <span className="shrink-0 font-semibold tabular-nums">
          {formatCommunityCount(followers)}
        </span>
        <ThemeText
          editing={editing}
          field="statsFollowersText"
          defaultValue={followersLabel}
          as="span"
          className="min-w-0 text-[12px] leading-tight"
          style={{ color: mutedColor }}
        />
      </div>
    </div>
  );
}

// Fixed pixel sizing rather than percentages -- with exactly two segments the
// sliding-highlight math (transitions-dev's "tabs sliding" pattern) is exact
// and doesn't fight the container's own padding/gap.
const COLUMNS_TOGGLE_SEGMENT = 40;
const COLUMNS_TOGGLE_GAP = 4;

function ColumnsToggle({
  columns,
  accent,
  textColor,
  onChange,
}: {
  columns: 1 | 2;
  accent: string;
  textColor: string;
  onChange: (columns: 1 | 2) => void;
}) {
  const options: { value: 1 | 2; label: string; icon: typeof LayoutGrid }[] = [
    { value: 2, label: "Two per row", icon: LayoutGrid },
    { value: 1, label: "One per row", icon: Rows2 },
  ];
  const activeIndex = columns === 2 ? 0 : 1;

  return (
    <div
      className="relative inline-flex items-center gap-1 rounded-full p-1"
      style={{ background: `${textColor}14` }}
    >
      <span
        aria-hidden="true"
        className="absolute top-1 left-1 rounded-full transition-transform duration-200 ease-out"
        style={{
          width: COLUMNS_TOGGLE_SEGMENT,
          height: COLUMNS_TOGGLE_SEGMENT,
          background: `${accent}26`,
          transform: `translateX(${activeIndex * (COLUMNS_TOGGLE_SEGMENT + COLUMNS_TOGGLE_GAP)}px)`,
        }}
      />
      {options.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          onClick={() => onChange(value)}
          aria-label={label}
          aria-pressed={columns === value}
          className="relative z-10 flex items-center justify-center rounded-full"
          style={{
            width: COLUMNS_TOGGLE_SEGMENT,
            height: COLUMNS_TOGGLE_SEGMENT,
            color: columns === value ? accent : textColor,
            opacity: columns === value ? 1 : 0.55,
          }}
        >
          <Icon size={18} />
        </button>
      ))}
    </div>
  );
}

/** Cards on / off for the catalogue tiles. One button that says what it
 *  does, next to the columns toggle: a card around each tile is Oakmonte's
 *  look, and plenty of shops want just the photo and the words. */
function TileCardToggle({
  plain,
  accent,
  textColor,
  onChange,
}: {
  plain: boolean;
  accent: string;
  textColor: string;
  onChange: (plain: boolean) => void;
}) {
  const Icon = plain ? SquareDashed : Square;
  return (
    <button
      type="button"
      onClick={() => onChange(!plain)}
      aria-pressed={!plain}
      aria-label={plain ? "Put cards back around products" : "Take the cards off products"}
      className="flex h-12 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold transition-colors duration-200 active:scale-[0.97]"
      style={{
        background: plain ? `${textColor}14` : `${accent}26`,
        color: plain ? textColor : accent,
      }}
    >
      <Icon size={16} />
      {plain ? "No cards" : "Cards"}
    </button>
  );
}

/** Linked products (?product=<id>) already opened on this page load. */
const openedLinks = new WeakSet<PreviewTile>();

export function CollectionsGrid({
  fallbackItems,
  fallbackProducts,
  textColor,
  mutedColor,
  tileBg,
  accent,
  editing,
  storeId,
}: {
  fallbackItems: { icon: ReactNode; label: string; count: number }[];
  fallbackProducts: { icon: ReactNode; name: string; price: number }[];
  textColor: string;
  mutedColor: string;
  tileBg: string;
  accent: string;
  editing?: ThemeEditingProps;
  /** Whose catalog to preview — the seller's own store while editing, or the
   * store actually being viewed on a public storefront. Always explicit:
   * see useStorefrontCatalog for why. */
  storeId: string | null;
}) {
  // No Collections / Products switch: collections first, then the products
  // that aren't in a collection, and a section with nothing in it isn't
  // drawn at all (storefront-catalog.ts).
  const { catalog, loading } = useStorefrontCatalog(storeId);
  const searchQuery = useContext(StorefrontSearchContext)?.query ?? "";
  const columns = editing?.columns ?? 2;
  const plain = editing?.plainTiles ?? true;
  // A collection opened as its own page, with the storefront's look read off
  // this grid at the moment it opened (see readStorefrontLook).
  const rootRef = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState<{ tile: PreviewTile; look: StorefrontLook } | null>(null);
  // Checkout isn't open before launch: a product tap explains that instead.
  const live = useContext(LiveStorefrontContext);
  const [openedProduct, setOpenedProduct] = useState<{
    tile: PreviewTile;
    look: StorefrontLook;
  } | null>(null);
  const lookColors = useRef({ textColor, mutedColor, tileBg, accent });
  lookColors.current = { textColor, mutedColor, tileBg, accent };
  function openProduct(tile: PreviewTile) {
    if (editing?.isEditing) {
      editing.onTileTapBlocked();
      return;
    }
    // Only on the real storefront; previews and the editor stay quiet.
    if (!live) return;
    setOpenedProduct({
      tile,
      look: readStorefrontLook(rootRef.current, { textColor, mutedColor, tileBg, accent }),
    });
  }
  // Arrived by a product's link: open it, once. The seed outlives this grid
  // (leaving for the Feed tab unmounts it), hence the module-level memory.
  const storefront = useStorefrontSeed(storeId);
  const linked = storefront?.linkedProduct?.tile ?? null;
  const storeUrl =
    storefront && !editing?.isEditing
      ? (storefront.canonical?.url ??
        "/shop/" + encodeURIComponent(storefront.store.store_username))
      : undefined;
  const productHref = (tile: PreviewTile) =>
    storeUrl ? productPageUrl(storeUrl, tile) : undefined;
  useEffect(() => {
    if (!linked || !live || openedLinks.has(linked)) return;
    openedLinks.add(linked);
    setOpenedProduct({
      tile: linked,
      look: readStorefrontLook(rootRef.current, lookColors.current),
    });
  }, [linked, live]);
  function openCollection(tile: PreviewTile) {
    if (editing?.isEditing) {
      editing.onTileTapBlocked();
      return;
    }
    setOpened({
      tile,
      look: readStorefrontLook(rootRef.current, { textColor, mutedColor, tileBg, accent }),
    });
  }
  const [allProducts, setAllProducts] = useState<StorefrontLook | null>(null);
  function openAllProducts() {
    if (editing?.isEditing) {
      editing.onTileTapBlocked();
      return;
    }
    setAllProducts(readStorefrontLook(rootRef.current, { textColor, mutedColor, tileBg, accent }));
  }
  // Products this grid doesn't show: past its limit, or inside a collection.
  const productCount = catalog?.productCount ?? 0;
  const hasMoreProducts = productCount > (catalog?.products.length ?? 0);
  // Searching has to look through those too, so it asks the server.
  const needle = searchQuery.trim();
  const found = useProductPages(needle && hasMoreProducts ? storeId : null, needle, 250);
  // The drop banner (PromoBanner, a separate block) asks for its drop's page
  // here, because this grid owns the tiles and the pages they open.
  const [openedDrop, setOpenedDrop] = useState<{ drop: LiveDrop; look: StorefrontLook } | null>(
    null,
  );
  useEffect(() => {
    if (!storeId) return;
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<OpenDropDetail>).detail;
      if (detail?.storeId !== storeId) return;
      setOpenedDrop({
        drop: detail.drop,
        look: readStorefrontLook(rootRef.current, lookColors.current),
      });
    };
    window.addEventListener(OPEN_DROP_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_DROP_EVENT, onOpen);
  }, [storeId]);
  // The "..." menu on every product tile (grid and collection page alike).
  const tileMenu = useProductTileMenu();
  // The seller's phone column count (1 or 2) still decides how dense the grid
  // is on a wide screen: 3 then 4 across, or 2 then 3 for the big-tile choice.
  const gridClass = `mt-2.5 grid gap-1.5 @3xl:mt-5 @3xl:gap-4 ${
    columns === 1
      ? "grid-cols-1 @3xl:grid-cols-2 @5xl:grid-cols-3"
      : "grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4"
  }`;

  function handleTileTap() {
    if (editing?.isEditing) editing.onTileTapBlocked();
  }

  // Blank while loading rather than demo tiles: the demo used to flash up in
  // front of a real catalogue for the first few hundred ms of every visit.
  if (loading) return <div className="mt-5 min-h-[240px]" />;

  const realCollections = catalog?.collections ?? [];
  const realProducts = catalog?.products ?? [];
  // Nothing real yet (a seller previewing before their first listing --
  // visitors never get here, see isStorefrontVisible): show both demo
  // sections so the whole design is there to judge.
  const demo = realCollections.length === 0 && realProducts.length === 0;

  // The columns toggle sits in whichever section header comes first.
  let toggleShown = false;
  const header = (title: string) => {
    const showToggle = !!editing?.isEditing && !toggleShown;
    toggleShown ||= showToggle;
    return (
      <div
        // StorefrontNav's Shop button scrolls here.
        data-storefront-section={title.toLowerCase()}
        className="flex items-center justify-between gap-2"
      >
        <span className="text-[15px] font-semibold @3xl:text-[24px]" style={{ color: textColor }}>
          {title}
        </span>
        {showToggle && editing ? (
          <div className="flex items-center gap-2">
            <TileCardToggle
              plain={plain}
              accent={accent}
              textColor={textColor}
              onChange={editing.onPlainTilesChange}
            />
            <ColumnsToggle
              columns={columns}
              accent={accent}
              textColor={textColor}
              onChange={editing.onColumnsChange}
            />
          </div>
        ) : null}
      </div>
    );
  };

  // The header's search bar (live storefront only) narrows by title.
  const matching = (tiles: PreviewTile[]) =>
    needle ? tiles.filter((t) => titleMatches(t.title, needle)) : tiles;
  const shownCollections = matching(realCollections);
  const shownProducts = needle && hasMoreProducts ? (found.products ?? []) : matching(realProducts);
  const searching = !!needle && hasMoreProducts && found.products === null;

  const searchNote = (text: string) => (
    <p className="mt-8 px-4 text-center text-[14px]" style={{ color: textColor, opacity: 0.6 }}>
      {text}
    </p>
  );

  const realSection = (kind: "collections" | "products", tiles: PreviewTile[]) => {
    return (
      <div key={kind} className="mt-5 px-4 @3xl:mt-14 @3xl:px-8">
        {header(kind === "collections" ? "Collections" : "Products")}
        <div className={gridClass}>
          {tiles.map((tile) => (
            <CatalogTile
              key={tile.id}
              tile={tile}
              mode={kind}
              textColor={textColor}
              mutedColor={mutedColor}
              tileBg={tileBg}
              accent={accent}
              editing={editing}
              plain={plain}
              onTap={kind === "collections" ? () => openCollection(tile) : () => openProduct(tile)}
              href={kind === "products" ? productHref(tile) : undefined}
              onOpen={kind === "collections" ? () => openCollection(tile) : undefined}
              onMenu={
                !live ? undefined : kind === "collections" ? tileMenu.openCollection : tileMenu.open
              }
            />
          ))}
        </div>
      </div>
    );
  };

  if (!demo) {
    return (
      <div ref={rootRef}>
        {shownCollections.length > 0 && realSection("collections", shownCollections)}
        {shownProducts.length > 0 && realSection("products", shownProducts)}
        {searching &&
          (found.failed ? (
            <button
              type="button"
              onClick={found.retry}
              className="mt-8 w-full px-4 text-center text-[14px] font-semibold"
              style={{ color: textColor }}
            >
              Couldn't search. Tap to try again
            </button>
          ) : (
            searchNote("Searching…")
          ))}
        {needle &&
          !searching &&
          shownProducts.length === 0 &&
          searchNote(`No products match "${needle}"`)}
        {needle && found.hasMore && (
          <div className="px-4 @3xl:px-8">
            <MoreProducts
              color={textColor}
              borderColor={mutedColor}
              loading={found.loadingMore}
              failed={found.failed}
              onMore={found.loadMore}
            />
          </div>
        )}
        {!needle && hasMoreProducts && (
          <div className="mt-5 px-4 @3xl:mt-8 @3xl:px-8">
            <button
              type="button"
              onClick={openAllProducts}
              className="h-12 w-full rounded-xl border text-[15px] font-semibold transition-transform duration-150 active:scale-[0.98]"
              style={{ color: textColor, borderColor: mutedColor }}
            >
              See all {productCount.toLocaleString()} products
            </button>
          </div>
        )}
        {allProducts && storeId && (
          <AllProductsPage
            storeId={storeId}
            look={allProducts}
            onClose={() => setAllProducts(null)}
            renderTile={(tile) => (
              <CatalogTile
                tile={tile}
                mode="products"
                textColor={allProducts.textColor}
                mutedColor={allProducts.mutedColor}
                tileBg={allProducts.tileBg}
                accent={allProducts.accent}
                plain={plain}
                onTap={() => openProduct(tile)}
                href={productHref(tile)}
                onMenu={live ? tileMenu.open : undefined}
              />
            )}
          />
        )}
        {openedDrop && (
          <DropPage
            drop={openedDrop.drop}
            look={openedDrop.look}
            onClose={() => setOpenedDrop(null)}
            renderCollection={(tile) => (
              <CatalogTile
                tile={tile}
                mode="collections"
                textColor={openedDrop.look.textColor}
                mutedColor={openedDrop.look.mutedColor}
                tileBg={openedDrop.look.tileBg}
                accent={openedDrop.look.accent}
                plain={plain}
                onTap={() => openCollection(tile)}
                onOpen={() => openCollection(tile)}
              />
            )}
            renderProduct={(tile) => (
              <CatalogTile
                tile={tile}
                mode="products"
                textColor={openedDrop.look.textColor}
                mutedColor={openedDrop.look.mutedColor}
                tileBg={openedDrop.look.tileBg}
                accent={openedDrop.look.accent}
                plain={plain}
                onTap={() => openProduct(tile)}
                href={productHref(tile)}
                onMenu={live ? tileMenu.open : undefined}
              />
            )}
          />
        )}
        {opened && (
          <CollectionPage
            collection={opened.tile}
            look={opened.look}
            onClose={() => setOpened(null)}
            renderTile={(tile) => (
              <CatalogTile
                tile={tile}
                mode="products"
                textColor={opened.look.textColor}
                mutedColor={opened.look.mutedColor}
                tileBg={opened.look.tileBg}
                accent={opened.look.accent}
                plain={plain}
                onTap={() => openProduct(tile)}
                href={productHref(tile)}
                onMenu={live ? tileMenu.open : undefined}
              />
            )}
          />
        )}
        {openedProduct && (
          <ProductPage
            tile={openedProduct.tile}
            look={openedProduct.look}
            onClose={() => setOpenedProduct(null)}
          />
        )}
        {tileMenu.element}
      </div>
    );
  }

  return (
    <>
      <div className="mt-5 px-4 @3xl:mt-14 @3xl:px-8">
        {header("Collections")}
        <div className={gridClass}>
          {fallbackItems.map((it, i) => (
            <button
              type="button"
              key={i}
              onClick={handleTileTap}
              className={plain ? "text-left" : "rounded-xl p-1 text-left"}
              style={plain ? undefined : { background: tileBg }}
            >
              <div
                className={`aspect-[4/5] w-full overflow-hidden rounded-lg ${plain ? "mb-2.5" : "mb-2"}`}
                style={{ background: `${accent}22` }}
              >
                <img src={productPlaceholder} alt="" className="h-full w-full object-cover" />
              </div>
              <p
                className={plain ? "text-[15px] font-medium" : "text-[13px] font-medium"}
                style={{ color: textColor }}
              >
                {it.label}
              </p>
              <p className={plain ? "text-[13px]" : "text-[11px]"} style={{ color: mutedColor }}>
                {it.count} items
              </p>
            </button>
          ))}
        </div>
      </div>
      <div className="mt-5 px-4 @3xl:mt-14 @3xl:px-8">
        {header("Products")}
        <div className={gridClass}>
          {/* One photo, so no dots and no variant counter — but the glass
              button still shows, or a seller evaluating themes before their
              first upload would be judging a tile missing part of its real
              design. */}
          {fallbackProducts.map((p, i) => (
            <div
              key={i}
              className={plain ? "text-left" : "rounded-xl p-1 text-left"}
              style={plain ? undefined : { background: tileBg }}
            >
              <div
                className={`relative aspect-[4/5] w-full overflow-hidden rounded-lg ${plain ? "mb-2.5" : "mb-2"}`}
                style={{ background: `${accent}22` }}
              >
                <img src={productPlaceholder} alt="" className="h-full w-full object-cover" />
                {!editing?.isEditing && (
                  <span
                    aria-hidden="true"
                    className={`absolute bottom-2 right-2 flex h-[36px] w-[36px] items-center justify-center rounded-full text-white ${GLASS_RIM}`}
                    style={glassClear}
                  >
                    <MoreHorizontal size={18} strokeWidth={2.5} />
                  </span>
                )}
              </div>
              <button type="button" onClick={handleTileTap} className="block w-full text-left">
                <p
                  className={
                    plain
                      ? "line-clamp-2 text-[15px] font-medium leading-snug"
                      : "truncate text-[13px] font-medium"
                  }
                  style={{ color: textColor }}
                >
                  {p.name}
                </p>
                <p
                  className={plain ? "mt-1 text-[15px] font-semibold" : "text-[11px]"}
                  style={{ color: plain ? textColor : mutedColor }}
                >
                  ₦{p.price.toLocaleString()}
                </p>
              </button>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

// The DROP banner. It renders only while the store has a real drop that
// hasn't ended (useStoreLiveDrop). With no drop there is no banner at all,
// in the editor as well as on the storefront, because an announcement of
// nothing is exactly the empty element this block used to be. The title is
// the drop's own, set where the seller creates the drop (/store/drops). The
// eyebrow stays the theme's editable copy, and the countdown is real,
// counting to the start and then to the end.
/** The drop banner's small label, the same in every theme. A seller can
 *  change it on their own store in the theme editor (promoEyebrow). */
export const DROP_EYEBROW = "New drop";

export function PromoBanner({
  storeId,
  eyebrow,
  cta,
  accent,
  accentTextColor,
  cardBg,
  textColor,
  editing,
}: {
  storeId: string | null;
  eyebrow: string;
  cta?: string;
  accent: string;
  /** Defaults to whichever of black/white actually reads on `accent` — a
   * fixed #0a0a0a default put black text on Monochrome's #111 button. */
  accentTextColor?: string;
  cardBg: string;
  textColor: string;
  editing?: ThemeEditingProps;
}) {
  const drop = useStoreLiveDrop(storeId);
  const ctaText = accentTextColor ?? readableTextColor(accent);
  const [now, setNow] = useState(() => new Date());
  const countdown = drop ? dropCountdown(drop, now) : null;
  const ticking = countdown !== null;

  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [ticking]);

  if (!drop) return null;

  // Tapping opens the drop's own page (DropPage, via CollectionsGrid).
  // Not while editing: the eyebrow is editable text there.
  const tappable = !editing?.isEditing && !!storeId;
  function openDrop() {
    if (!tappable || !drop || !storeId) return;
    window.dispatchEvent(
      new CustomEvent<OpenDropDetail>(OPEN_DROP_EVENT, { detail: { storeId, drop } }),
    );
  }

  return (
    <div
      className={`relative mx-4 mt-5 rounded-2xl p-3.5 @3xl:mx-8 @3xl:mt-10 @3xl:p-6 ${
        tappable ? "cursor-pointer transition-transform duration-150 active:scale-[0.98]" : ""
      }`}
      style={{ background: cardBg, border: `1px solid ${accent}55` }}
      role={tappable ? "button" : undefined}
      tabIndex={tappable ? 0 : undefined}
      aria-label={tappable ? `Open ${drop.title}` : undefined}
      onClick={tappable ? openDrop : undefined}
      onKeyDown={
        tappable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openDrop();
              }
            }
          : undefined
      }
    >
      {editing?.isEditing && (
        <BlockRemoveButton
          onClick={() => editing.onRemoveBlock("promo")}
          className="-right-2 -top-2.5"
        />
      )}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <ThemeText
            editing={editing}
            field="promoEyebrow"
            defaultValue={eyebrow}
            as="p"
            className="text-[11px] font-semibold uppercase tracking-[0.14em]"
            style={{ color: accent }}
          />
          <p className="mt-1 text-[14px] font-semibold leading-tight" style={{ color: textColor }}>
            {drop.title}
          </p>
        </div>
        {countdown ? (
          <div className="shrink-0 text-right" style={{ color: accent }}>
            <p className="text-[10px] font-semibold uppercase tracking-[0.12em] opacity-80">
              {countdown.label}
            </p>
            <p className="text-[13px] font-semibold tabular-nums">
              {formatCountdown(countdown.msLeft)}
            </p>
          </div>
        ) : (
          <span
            className="shrink-0 rounded-full px-3 py-2 text-[11px] font-semibold whitespace-nowrap"
            style={{ background: accent, color: ctaText }}
          >
            {cta ?? "Shop now"}
          </span>
        )}
      </div>
    </div>
  );
}

// Second half of the same rule as StatsRow: the block's title is the
// seller's to word (every theme names its community differently — "Community
// fits", "From the atelier"), but the line under it is now a real count of
// people wearing this store's pieces, not a hardcoded "142 people wearing it
// today" or a placeholder note about fabric.
export function FooterTeaser({
  label,
  clusterColors,
  cardBg,
  textColor,
  mutedColor,
  accent,
  storeId,
  editing,
}: {
  label: string;
  clusterColors: string[];
  cardBg: string;
  textColor: string;
  mutedColor: string;
  accent: string;
  storeId: string | null;
  editing?: ThemeEditingProps;
}) {
  const { wearing } = useStoreCommunityCounts(storeId);
  return (
    <div
      className="relative mx-4 my-5 flex items-center justify-between rounded-xl px-3.5 py-3"
      style={{ background: cardBg }}
    >
      {editing?.isEditing && (
        <BlockRemoveButton
          onClick={() => editing.onRemoveBlock("footer")}
          className="-right-2 -top-2.5"
        />
      )}
      <div className="min-w-0 flex-1">
        <ThemeText
          editing={editing}
          field="footerLabel"
          defaultValue={label}
          as="p"
          className="text-[13px] font-semibold"
          style={{ color: textColor }}
        />
        <p className="truncate text-[11px]" style={{ color: mutedColor }}>
          <span className="font-semibold tabular-nums">{formatCommunityCount(wearing)}</span>{" "}
          wearing it
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <div className="flex -space-x-1.5">
          {clusterColors.map((c, i) => (
            <div
              key={i}
              className="h-5 w-5 rounded-full border"
              style={{ background: c, borderColor: cardBg }}
            />
          ))}
        </div>
        <ChevronRight size={14} style={{ color: accent }} />
      </div>
    </div>
  );
}

/** The four arrangeable blocks in the active layout's order. Shared by the
 *  hand-written themes and ThemeSpecFull, so all 50 behave the same.
 *
 *  With stickyBottom on, the blocks that sit below the grid (blocksBelowGrid)
 *  go into one `position: sticky; bottom: 0` strip, so they stay on screen
 *  while the grid scrolls under them. A big catalogue then doesn't bury them
 *  at the very end, and a small store that leaves it off isn't forced into
 *  it. The strip takes the theme's own background, and nothing else: no
 *  fade or shadow above it (a dark fade read as a smear over the grid).
 *  Whether it's on is resolveStickyBottom: the seller's choice, or more than
 *  12 items when they haven't chosen. It pins against the
 *  nearest scroll container: the storefront sheet on a profile, or the
 *  phone frame in the editor. Nothing between the strip and that container
 *  may be overflow:hidden/auto, or it stops sticking (that is why the
 *  sideways-drag guard uses overflow-x: clip, which is not a scroll
 *  container). */
export function LayoutBlocks({
  editing,
  blocks,
  storeId,
  bg,
  brandName,
}: {
  editing: ThemeEditingProps | undefined;
  blocks: Partial<Record<ArrangeableBlockId, ReactNode>>;
  storeId: string | null;
  bg: string;
  /** The store's name, for the closing footer every theme ends with. */
  brandName?: string;
}) {
  const drop = useStoreLiveDrop(storeId);
  const layoutId = editing?.layoutId ?? "hero-led";
  // Retired blocks (layout-presets.ts) are built by every theme but not shown.
  const order = liveOrder(layoutId);
  const render = (ids: ArrangeableBlockId[]) =>
    ids.map((id) => <Fragment key={id}>{blocks[id]}</Fragment>);

  const catalog = useStoreCatalogReadiness(storeId);
  const sticky = resolveStickyBottom(editing?.stickyBottom ?? null, catalog.gridItemCount);

  const below = blocksBelowGrid(layoutId, editing?.hiddenBlocks ?? [], drop !== null);
  const footer = brandName ? <StoreFooter brandName={brandName} bg={bg} storeId={storeId} /> : null;
  if (!sticky || below.length === 0)
    return (
      <>
        {render(order)}
        {footer}
      </>
    );

  const above = order.filter((id) => !below.includes(id));
  return (
    <>
      {render(above)}
      <div
        // -1px, with the padding grown by the same pixel: iOS lands a sticky
        // box on fractional pixels, and flush at bottom:0 it left a hairline
        // of the grid showing between the strip and the screen edge.
        className="sticky -bottom-px z-20 pb-[calc(max(env(safe-area-inset-bottom),0.75rem)+1px)]"
        style={{ background: bg }}
      >
        {render(below)}
      </div>
      {footer}
    </>
  );
}

/** The close of every storefront, whatever the theme: the store's name, a
 *  copyright line, and "Built with Oakmonte" as a plain, obvious link home.
 *  Not one of the arrangeable blocks -- it always comes last and can't be
 *  hidden or moved. Colours come from the theme's own background, so it reads
 *  on light and dark themes alike without a per-theme value. After the
 *  stick-to-page strip, so at the very end of the page the strip scrolls up
 *  above it rather than covering it. */
function StoreFooter({
  brandName,
  bg,
  storeId,
}: {
  brandName: string;
  bg: string;
  storeId: string | null;
}) {
  // Shipping Policy appears only when the seller has written one (Settings).
  const { policy, logoUrl } = useStoreShippingPolicy(storeId);
  const [policyOpen, setPolicyOpen] = useState(false);
  const dark = isDark(bg);
  const ink = dark ? "#ffffff" : "#111111";
  const muted = dark ? "rgba(255,255,255,0.6)" : "rgba(17,17,17,0.55)";
  const line = dark ? "rgba(255,255,255,0.12)" : "rgba(17,17,17,0.1)";
  return (
    <footer
      className="mx-5 mt-10 border-t pb-12 pt-10 @3xl:mx-8 @3xl:mt-24 @3xl:pt-14"
      style={{ borderColor: line }}
    >
      <p
        className="text-[22px] font-bold uppercase leading-tight tracking-tight"
        style={{ color: ink }}
      >
        {brandName}
      </p>
      <p className="mt-2 text-[14px]" style={{ color: muted }}>
        &copy; {brandName} &middot; All rights reserved
      </p>
      <div className="mt-5 flex items-center justify-between gap-4">
        <a
          href="https://oakmonte.store"
          target="_blank"
          rel="noopener"
          // On hover it lifts a little, slowly, and takes the page's full text colour --
          // the same ink the store name uses, so it reads on any background.
          className="inline-block text-[12px] font-medium uppercase tracking-[0.12em] text-[var(--c)] underline decoration-1 underline-offset-4 transition-[transform,color] duration-500 ease-out hover:-translate-y-1 hover:text-[var(--hc)]"
          style={
            {
              "--c": muted,
              "--hc": ink,
            } as React.CSSProperties
          }
        >
          Built with Oakmonte
        </a>
        {policy && (
          <button
            type="button"
            onClick={() => setPolicyOpen(true)}
            className="shrink-0 border-b pb-0.5 text-[13px] font-semibold tracking-[0.08em]"
            style={{ color: ink, borderColor: line }}
          >
            Shipping Policy
          </button>
        )}
      </div>
      {policyOpen && policy && (
        <ShippingPolicyDialog
          brandName={brandName}
          logoUrl={logoUrl}
          policy={policy}
          onClose={() => setPolicyOpen(false)}
        />
      )}
    </footer>
  );
}

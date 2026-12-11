import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "lucide-react";
import { useStorefrontPage } from "./live-storefront";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { loadDropPage, type PreviewTile } from "./storefront-catalog";
import type { StorefrontLook } from "./storefront-look";
import { dropCountdown, formatCountdown, type LiveDrop } from "@/lib/drops";

// The same push as CollectionPage: iOS's curve, a quicker close.
const PUSH = "cubic-bezier(0.32, 0.72, 0, 1)";
const OPEN_MS = 380;
const CLOSE_MS = 260;

// Fired by the storefront's drop banner (PromoBanner) and answered by
// CollectionsGrid, which owns the tiles, the collection page and the product
// page that a drop page opens into. The banner and the grid are separate
// theme blocks, so an event is what connects them.
export const OPEN_DROP_EVENT = "oak:open-drop";
export type OpenDropDetail = { storeId: string; drop: LiveDrop };

/** A drop opened as its own page: the timer pinned at the top, then the
 *  drop's collections and products as the theme's own tiles. Collections
 *  open their own page over this one. */
export function DropPage({
  drop,
  look,
  onClose,
  renderCollection,
  renderProduct,
}: {
  drop: LiveDrop;
  look: StorefrontLook;
  onClose: () => void;
  renderCollection: (tile: PreviewTile) => ReactNode;
  renderProduct: (tile: PreviewTile) => ReactNode;
}) {
  const [shown, setShown] = useState(false);
  const [closing, setClosing] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof loadDropPage>> | null>(null);
  const [now, setNow] = useState(() => new Date());
  const reduceMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    let cancelled = false;
    void loadDropPage(drop.id).then((d) => {
      if (!cancelled) setData(d);
    });
    const raf = requestAnimationFrame(() => setShown(true));
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [drop.id]);

  const countdown = dropCountdown(drop, now);
  const ticking = countdown !== null;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [ticking]);

  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function close() {
    if (closing) return;
    setClosing(true);
    setShown(false);
    closeTimer.current = setTimeout(onClose, reduceMotion ? 150 : CLOSE_MS);
  }
  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );
  useOverlayHistory(!closing, close);
  useStorefrontPage(!closing, close);

  const pageStyle: CSSProperties = {
    background: look.background,
    backgroundImage: look.backgroundImage,
    fontFamily: look.fontFamily,
    color: look.textColor,
    transform: reduceMotion ? undefined : shown ? "translateX(0)" : "translateX(100%)",
    opacity: reduceMotion ? (shown ? 1 : 0) : 1,
    transition: reduceMotion
      ? "opacity 150ms ease"
      : `transform ${closing ? CLOSE_MS : OPEN_MS}ms ${PUSH}`,
    boxShadow: "-12px 0 32px rgba(0,0,0,0.25)",
  };

  const collections = data?.collections ?? [];
  const products = data?.products ?? [];
  const empty = data !== null && collections.length === 0 && products.length === 0;

  const grid = (tiles: PreviewTile[], render: (t: PreviewTile) => ReactNode) => (
    <div className="mt-2.5 grid grid-cols-2 gap-1.5">
      {tiles.map((tile, i) => (
        <div
          key={tile.id}
          className="animate-in fade-in slide-in-from-bottom-2 duration-300"
          style={{ animationDelay: `${Math.min(i, 7) * 40}ms`, animationFillMode: "both" }}
        >
          {render(tile)}
        </div>
      ))}
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] overflow-hidden" role="dialog" aria-label={drop.title}>
      <div
        className="absolute inset-0 bg-black"
        style={{
          opacity: shown ? 0.3 : 0,
          transition: `opacity ${closing ? CLOSE_MS : OPEN_MS}ms ease`,
        }}
        onClick={close}
      />
      <div className="absolute inset-0" style={pageStyle}>
        <div className="absolute inset-0 overflow-y-auto overscroll-contain">
          {/* The timer stays pinned at the top while the drop scrolls under it. */}
          <div
            className="sticky top-0 z-10 px-3 pb-3"
            style={{
              background: look.background,
              paddingTop: "calc(env(safe-area-inset-top) + 12px)",
            }}
          >
            <div
              className="flex items-center gap-3 rounded-2xl p-3"
              style={{ background: look.tileBg, border: `1px solid ${look.accent}55` }}
            >
              <button
                type="button"
                onClick={close}
                aria-label="Back"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform duration-150 active:scale-95"
                style={{ background: `${look.textColor}12`, color: look.textColor }}
              >
                <ChevronLeft size={22} strokeWidth={2.5} />
              </button>
              <p className="min-w-0 flex-1 truncate text-[16px] font-semibold leading-tight">
                {drop.title}
              </p>
              {countdown && (
                <div className="shrink-0 text-right" style={{ color: look.accent }}>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] opacity-80">
                    {countdown.label}
                  </p>
                  <p className="text-[15px] font-semibold tabular-nums">
                    {formatCountdown(countdown.msLeft)}
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+104px)] md:pb-[calc(env(safe-area-inset-bottom)+32px)]">
            {data === null ? (
              <div className="grid grid-cols-2 gap-1.5">
                {Array.from({ length: 4 }, (_, i) => (
                  <div
                    key={i}
                    className="aspect-[4/5] animate-pulse rounded-xl"
                    style={{ background: look.tileBg }}
                  />
                ))}
              </div>
            ) : empty ? (
              <p className="py-16 text-center text-[14px]" style={{ color: look.mutedColor }}>
                Nothing in this drop yet.
              </p>
            ) : (
              <>
                {collections.length > 0 && (
                  <div className="px-1">
                    <p className="text-[15px] font-semibold">Collections</p>
                    {grid(collections, renderCollection)}
                  </div>
                )}
                {products.length > 0 && (
                  <div className={`px-1 ${collections.length > 0 ? "mt-6" : ""}`}>
                    <p className="text-[15px] font-semibold">Products</p>
                    {grid(products, renderProduct)}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

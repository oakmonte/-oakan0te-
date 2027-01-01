import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "lucide-react";
import { GLASS_RIM, glassClear } from "@/lib/liquid-glass";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { useStorefrontPage } from "./live-storefront";
import type { StorefrontLook } from "./storefront-look";

// iOS's own push curve; the close is quicker than the open (it gets out of
// the way) and travels the same path back, so the page goes where it came
// from.
const PUSH = "cubic-bezier(0.32, 0.72, 0, 1)";
const OPEN_MS = 380;
const CLOSE_MS = 260;

/** A full-screen page over a storefront, in its theme's look. Pushes in from the
 *  right and back out the same way (or the phone's back gesture). */
export function PushPage({
  label,
  look,
  onClose,
  children,
}: {
  label: string;
  look: StorefrontLook;
  onClose: () => void;
  children: ReactNode;
}) {
  const [shown, setShown] = useState(false);
  const [closing, setClosing] = useState(false);
  const reduceMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    // Next frame, so the push animates from off-screen.
    const raf = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(raf);
  }, []);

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
  // The phone's back gesture / browser back closes the page, like any page.
  useOverlayHistory(!closing, close);
  // On the live storefront the bottom bar stays over this page.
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

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] overflow-hidden" role="dialog" aria-label={label}>
      {/* The storefront dims a touch as the page slides over it. */}
      <div
        className="absolute inset-0 bg-black"
        style={{
          opacity: shown ? 0.3 : 0,
          transition: `opacity ${closing ? CLOSE_MS : OPEN_MS}ms ease`,
        }}
        onClick={close}
      />
      {/* The slide lives on this wrapper, not on the scroller: the back
          button is pinned to the wrapper, so it stays put while the page
          scrolls under it. */}
      <div className="absolute inset-0" style={pageStyle}>
        <button
          type="button"
          onClick={close}
          aria-label="Back"
          className={`absolute z-10 flex h-10 w-10 items-center justify-center rounded-full text-white transition-transform duration-150 active:scale-95 ${GLASS_RIM}`}
          // Sits inside the hero card's corner, inset by the same 12px the
          // card is inset from the screen.
          style={{ ...glassClear, top: "calc(env(safe-area-inset-top) + 24px)", left: 24 }}
        >
          <ChevronLeft size={22} strokeWidth={2.5} />
        </button>
        <div className="absolute inset-0 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

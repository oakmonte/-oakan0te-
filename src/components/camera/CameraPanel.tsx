import { type PointerEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { useOverlayHistory } from "@/hooks/use-overlay-history";

type CameraPanelProps = {
  open: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
  /** What the sheet wants, including its bottom padding (the home-indicator
   *  inset on an iPhone). Clamped to 78dvh. */
  height?: number;
  /** Every other CameraPanel consumer lives inside the black camera/after-shot
   *  editor and wants the default dark sheet. The publish page is the one
   *  deliberate white-background exception (see __root.tsx) — this lets its
   *  sheets match without changing the shared default. */
  light?: boolean;
  /** Pinned between the title and the scrolling content — for controls that
   *  must stay put while the list moves under them (the sound sheet's search
   *  box and genre chips). Content passed as children scrolls; this doesn't. */
  toolbar?: ReactNode;
  /** The header's right-hand side, in place of the plain close button — for a
   *  sheet whose way out means something, like Filters' Reset and Done (Done
   *  keeps the look; the backdrop, the back gesture and a swipe down drop it). */
  actions?: ReactNode;
};

// Past this far down, or flicked faster than this (px/ms), a drag on the
// header closes the sheet; anything less springs back.
const DISMISS_DISTANCE = 90;
const DISMISS_VELOCITY = 0.6;
// Movement before a press on the header counts as a drag rather than a tap —
// so a tap on the close button is still a tap.
const DRAG_SLOP = 8;

// The bottom sheet every camera and after-shot tool opens in.
//
// Three ways out besides the header's own button, all landing on `onClose`:
// tapping above the sheet, the back gesture (useOverlayHistory gives the open
// sheet its own history entry), and dragging the header down. The grabber
// promised that drag long before it existed; now it does what it says.
export default function CameraPanel({
  open,
  title,
  children,
  onClose,
  height = 320,
  light = false,
  toolbar,
  actions,
}: CameraPanelProps) {
  const titleId = useId();
  useOverlayHistory(open, onClose);

  // Prevent page scrolling while panel is open.
  useEffect(() => {
    if (!open) return;

    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // Escape key closes panel.
  useEffect(() => {
    if (!open) return;

    const listener = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };

    window.addEventListener("keydown", listener);

    return () => {
      window.removeEventListener("keydown", listener);
    };
  }, [open, onClose]);

  // Swipe-down-to-close, on the header only: the content below scrolls, and
  // a drag there has to stay a scroll.
  const drag = useRef<{ id: number; y0: number; t0: number; active: boolean } | null>(null);
  const [dragY, setDragY] = useState<number | null>(null);

  const onHeaderDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!open || (e.pointerType === "mouse" && e.button !== 0)) return;
    drag.current = { id: e.pointerId, y0: e.clientY, t0: e.timeStamp, active: false };
  };
  const onHeaderMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = e.clientY - d.y0;
    if (!d.active) {
      if (dy < DRAG_SLOP) return;
      // Captured only now: capturing on press would steal the click from a
      // header button that was simply tapped.
      d.active = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    setDragY(Math.max(0, dy));
  };
  const onHeaderUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.active || d.id !== e.pointerId) return;
    const dy = e.clientY - d.y0;
    const velocity = dy / Math.max(1, e.timeStamp - d.t0);
    setDragY(null);
    if (e.type === "pointerup" && (dy > DISMISS_DISTANCE || velocity > DISMISS_VELOCITY)) {
      onClose();
    }
  };

  const ink = light ? "#000" : "#fff";
  const clamped = `min(${height}px, 78dvh)`;

  return (
    <>
      {/* Backdrop: a tap-outside target, deliberately undimmed. It covers
          whatever slice of the live camera/media preview is still visible
          above the sheet, and that slice is the very thing panels like
          Filters exist to let you judge -- a dim (or a blur) over it made the
          preview lie about the look being picked. */}
      <div
        onClick={onClose}
        className="fixed inset-0 z-40"
        style={{ pointerEvents: open ? "auto" : "none" }}
      />

      <div
        // Closed panels stay mounted below the screen (so they can slide in).
        // pointer-events alone left every button in them reachable by
        // keyboard and screen readers -- the Sound panel's 20 genre chips
        // were read out on a screen that showed none of them.
        inert={!open}
        aria-hidden={!open}
        role="dialog"
        aria-modal={open}
        aria-labelledby={titleId}
        className="fixed left-0 right-0 z-50 flex flex-col"
        style={{
          bottom: 0,
          color: ink,
          // Clamped, not trusted. `height` is what the panel WANTS; a tall one
          // asked for on a short phone would reach past the top of the screen
          // and take its own close affordance with it. `dvh` rather than `vh`
          // so the browser chrome that slides in and out on mobile Safari is
          // already accounted for.
          height: clamped,
          // Past its own height plus its shadow, so no glow is left along the
          // bottom edge of the screen while it's put away.
          transform: open ? `translateY(${dragY ?? 0}px)` : "translateY(calc(100% + 56px))",
          transition: dragY !== null ? "none" : "transform 300ms cubic-bezier(0.22, 1, 0.36, 1)",
          pointerEvents: open ? "auto" : "none",
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          background: light ? "#fff" : "#0E0E0F",
          borderTop: light ? "1px solid rgba(0,0,0,.08)" : "1px solid rgba(255,255,255,.10)",
          boxShadow: "0 -12px 40px rgba(0,0,0,.45)",
          // The home indicator where there is one; a little air where there
          // isn't.
          paddingBottom: "max(env(safe-area-inset-bottom), 12px)",
          willChange: "transform",
        }}
      >
        {/* Header, and the handle to drag the sheet down by. */}
        <div
          onPointerDown={onHeaderDown}
          onPointerMove={onHeaderMove}
          onPointerUp={onHeaderUp}
          onPointerCancel={onHeaderUp}
          className="relative flex h-14 shrink-0 items-center gap-2 pl-5 pr-3"
          style={{ touchAction: "none" }}
        >
          <div
            aria-hidden
            className="absolute left-1/2 top-1.5 h-[5px] w-9 -translate-x-1/2 rounded-full"
            style={{ background: light ? "rgba(0,0,0,.16)" : "rgba(255,255,255,.28)" }}
          />
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-[17px] font-semibold">
            {title}
          </h2>
          {actions ?? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="oak-motion-control flex h-11 w-11 shrink-0 items-center justify-center rounded-full active:scale-90"
              style={{ background: light ? "rgba(0,0,0,.06)" : "rgba(255,255,255,.10)" }}
            >
              <X size={20} strokeWidth={2.25} />
            </button>
          )}
        </div>

        {toolbar && <div className="shrink-0 px-4">{toolbar}</div>}

        {/* Content. Takes whatever the clamped panel has left after the
            header and any pinned toolbar — as a flex child rather than a
            hand-computed calc(), so a toolbar doesn't have to know its own
            height for the list to end at the right place. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">{children}</div>
      </div>
    </>
  );
}

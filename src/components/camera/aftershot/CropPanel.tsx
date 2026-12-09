import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Check, RotateCcw } from "lucide-react";
import { composeCropRect, isCropNoop, type CropRect } from "@/lib/crop-rect";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { useArmed } from "@/components/studio/use-armed";

type Handle = "nw" | "ne" | "sw" | "se" | "n" | "s" | "w" | "e";

// Each choice carries a plain name and draws its own shape, so nobody has to
// know what "4:5" means to pick the tall one. The ratio is still in the
// accessible name for people who do.
const ASPECT_PRESETS: { id: string; label: string; aspect: number | null }[] = [
  { id: "free", label: "Free", aspect: null },
  { id: "1:1", label: "Square", aspect: 1 },
  { id: "4:5", label: "Portrait", aspect: 4 / 5 },
  { id: "3:4", label: "Photo", aspect: 3 / 4 },
  { id: "9:16", label: "Story", aspect: 9 / 16 },
  { id: "16:9", label: "Wide", aspect: 16 / 9 },
];

/** Height the crop sheet takes at the bottom of the screen, home-indicator
 *  inset included: header (60) + ratio row (84) + inset (34). A host whose
 *  media box reaches the bottom of the screen reserves this while Crop is open,
 *  so the bottom handles never sit under the sheet. Keep it in step with the
 *  sheet's rows below. */
export const PANEL_HEIGHT = 178;

// Every handle's touch area is a full 48px thumb target. It sits mostly INSIDE
// the frame (only HANDLE_OUT pokes out), so a frame touching the screen edge —
// any landscape photo, any full-bleed capture — still has its whole handle on
// screen. The old 26px corners were centred on the corner, half off-screen.
const HANDLE_HIT = 48;
const HANDLE_OUT = 14;
const MIN_CROP = 44;

type Rect = { x: number; y: number; w: number; h: number };

function centeredRect(boxW: number, boxH: number, aspect: number | null): Rect {
  if (boxW <= 0 || boxH <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  if (aspect === null) return { x: 0, y: 0, w: boxW, h: boxH };
  const boxAspect = boxW / boxH;
  let w: number;
  let h: number;
  if (aspect > boxAspect) {
    w = boxW;
    h = w / aspect;
  } else {
    h = boxH;
    w = h * aspect;
  }
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

// Resize from an edge or a corner. The previous version only had corners, and it
// derived height from width alone whenever an aspect was locked — so dragging a
// corner vertically did nothing at all. Here the aspect is satisfied by taking
// whichever axis the finger moved furthest on, then the result is clamped inside
// the box without letting the clamp break the ratio.
function resizeRect(
  start: Rect,
  handle: Handle,
  px: number,
  py: number,
  aspect: number | null,
  boxW: number,
  boxH: number,
): Rect {
  const touchesN = handle.includes("n");
  const touchesS = handle.includes("s");
  const touchesW = handle.includes("w");
  const touchesE = handle.includes("e");

  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;

  const cx = Math.max(0, Math.min(boxW, px));
  const cy = Math.max(0, Math.min(boxH, py));

  if (touchesW) left = Math.min(cx, right - MIN_CROP);
  if (touchesE) right = Math.max(cx, left + MIN_CROP);
  if (touchesN) top = Math.min(cy, bottom - MIN_CROP);
  if (touchesS) bottom = Math.max(cy, top + MIN_CROP);

  let w = right - left;
  let h = bottom - top;

  if (aspect !== null) {
    // Anchor is the side (or corner) opposite the one being dragged.
    const anchorX = touchesW ? right : left;
    const anchorY = touchesN ? bottom : top;

    // Drive from whichever axis this handle actually controls; corners use the
    // larger implied size so the crop tracks the finger on both axes.
    const fromW = w;
    const fromH = h * aspect;
    let targetW: number;
    if (touchesW || touchesE) {
      targetW = touchesN || touchesS ? Math.max(fromW, fromH) : fromW;
    } else {
      targetW = fromH;
    }
    let targetH = targetW / aspect;

    // Clamp against the box, preserving the ratio.
    const maxW = touchesW ? anchorX : boxW - anchorX;
    const maxH = touchesN ? anchorY : boxH - anchorY;
    if (targetW > maxW) {
      targetW = maxW;
      targetH = targetW / aspect;
    }
    if (targetH > maxH) {
      targetH = maxH;
      targetW = targetH * aspect;
    }
    targetW = Math.max(MIN_CROP, targetW);
    targetH = Math.max(MIN_CROP / aspect, targetH);

    left = touchesW ? anchorX - targetW : anchorX;
    top = touchesN ? anchorY - targetH : anchorY;
    w = targetW;
    h = targetH;
  }

  // Final containment.
  left = Math.max(0, Math.min(left, boxW - w));
  top = Math.max(0, Math.min(top, boxH - h));
  return { x: left, y: top, w, h };
}

/** True when the frame still covers the whole box — nothing cropped yet in
 *  this session. Half a pixel of slack for float noise from resizes. */
function coversBox(rect: Rect | null, boxW: number, boxH: number): boolean {
  if (!rect) return true;
  return rect.x <= 0.5 && rect.y <= 0.5 && rect.w >= boxW - 0.5 && rect.h >= boxH - 0.5;
}

function sameCrop(a: CropRect | null, b: CropRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

type CropPanelProps = {
  open: boolean;
  // The after-shot page's own mounted media box — same element Crop draws
  // its overlay on top of, same pattern TextPanel takes a containerRef for.
  containerRef: React.RefObject<HTMLDivElement | null>;
  // Owned by the after-shot page (from its own real <img onLoad>/<video
  // onLoadedMetadata>) and passed down — CropPanel no longer probes for
  // this itself.
  naturalSize: { w: number; h: number } | null;
  // The committed crop, fractional and relative to the ORIGINAL untouched
  // media — see crop-rect.ts. CropPanel no longer bakes a crop into the
  // media itself; it only ever proposes a new value for this. The live
  // preview (create.after-shot.index.tsx) is what makes that visible, by
  // simulating the crop with CSS on the still-uncropped media element.
  cropRect: CropRect | null;
  onCropChange: (rect: CropRect | null) => void;
  onClose: () => void;
};

export default function CropPanel(props: CropPanelProps) {
  // Mounted only while open, so the back-gesture entry, the armed Cancel and
  // the "crop when opened" snapshot all start fresh each time Crop opens.
  if (!props.open) return null;
  return <CropEditor {...props} />;
}

function CropEditor({
  containerRef,
  naturalSize,
  cropRect,
  onCropChange,
  onClose,
}: CropPanelProps) {
  // Position AND size of the media box in viewport coordinates. CropPanel renders
  // as a sibling of that box (not a child), so its controls can anchor to the
  // screen while the crop surface still lines up exactly with the media.
  const [boxRect, setBoxRect] = useState<{
    left: number;
    top: number;
    w: number;
    h: number;
  } | null>(null);
  // Deliberately read boxRect.w/.h at each use site rather than deriving a
  // { w, h } object: a fresh object every render would give every callback that
  // depends on it a new identity, re-subscribing the window pointer listeners on
  // every single frame of a drag.
  const [aspectId, setAspectId] = useState("free");
  const [rect, setRect] = useState<Rect | null>(null);
  // The thirds grid only shows while a finger is on the frame: it helps line a
  // shot up, and the rest of the time it's just lines over the picture.
  const [dragging, setDragging] = useState(false);

  // What the crop was when the tool opened. Reset proposes "no crop" live (so
  // the whole picture comes back to frame against); Cancel puts this back.
  const [openedWith] = useState<CropRect | null>(cropRect);
  const [cancelArmed, setCancelArmed] = useArmed();

  const dragRef = useRef<
    | { mode: "move"; startX: number; startY: number; startRect: Rect }
    | { mode: "resize"; handle: Handle; startRect: Rect }
    | null
  >(null);

  // Reads size off containerRef (the PARENT's media box) instead of a
  // box this component owns — same media element the whole after-shot
  // page shares, not a second copy rendered just for cropping.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setBoxRect({ left: r.left, top: r.top, w: r.width, h: r.height });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, [containerRef]);

  // First measure: frame the whole box. Later size changes (the host making
  // room for this sheet, Reset bringing the uncropped picture back, a rotation)
  // carry the frame along proportionally instead of leaving it in stale pixels.
  const lastBox = useRef<{ w: number; h: number } | null>(null);
  const boxW = boxRect?.w ?? 0;
  const boxH = boxRect?.h ?? 0;
  useEffect(() => {
    if (boxW <= 0 || boxH <= 0) return;
    const prev = lastBox.current;
    lastBox.current = { w: boxW, h: boxH };
    if (!prev) {
      setRect(centeredRect(boxW, boxH, null));
      return;
    }
    if (prev.w === boxW && prev.h === boxH) return;
    const sx = boxW / prev.w;
    const sy = boxH / prev.h;
    setRect((r) =>
      r ? { x: r.x * sx, y: r.y * sy, w: r.w * sx, h: r.h * sy } : centeredRect(boxW, boxH, null),
    );
  }, [boxW, boxH]);

  const applyAspect = useCallback(
    (id: string) => {
      setAspectId(id);
      setCancelArmed(false);
      if (!boxRect) return;
      const preset = ASPECT_PRESETS.find((p) => p.id === id);
      setRect(centeredRect(boxRect.w, boxRect.h, preset?.aspect ?? null));
    },
    [boxRect, setCancelArmed],
  );

  const handlePointerMove = useCallback(
    (clientX: number, clientY: number) => {
      const drag = dragRef.current;
      const el = containerRef.current;
      if (!drag || !el || !boxRect) return;
      const b = el.getBoundingClientRect();
      const px = clientX - b.left;
      const py = clientY - b.top;
      const aspect = ASPECT_PRESETS.find((p) => p.id === aspectId)?.aspect ?? null;

      if (drag.mode === "resize") {
        // Resize from the rect as it was when the gesture STARTED. Feeding the
        // live rect back in made every move compound the last one, so the crop
        // accelerated away from the finger.
        setRect(resizeRect(drag.startRect, drag.handle, px, py, aspect, boxRect.w, boxRect.h));
      } else {
        const dx = clientX - drag.startX;
        const dy = clientY - drag.startY;
        setRect({
          ...drag.startRect,
          x: Math.max(0, Math.min(boxRect.w - drag.startRect.w, drag.startRect.x + dx)),
          y: Math.max(0, Math.min(boxRect.h - drag.startRect.h, drag.startRect.y + dy)),
        });
      }
    },
    [containerRef, boxRect, aspectId],
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => handlePointerMove(e.clientX, e.clientY);
    const onUp = () => {
      dragRef.current = null;
      setDragging(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [handlePointerMove]);

  const startMove = useCallback(
    (e: ReactPointerEvent) => {
      if (!rect) return;
      e.stopPropagation();
      setCancelArmed(false);
      setDragging(true);
      dragRef.current = { mode: "move", startX: e.clientX, startY: e.clientY, startRect: rect };
    },
    [rect, setCancelArmed],
  );

  const startResize = useCallback(
    (handle: Handle) => (e: ReactPointerEvent) => {
      if (!rect) return;
      e.stopPropagation();
      setCancelArmed(false);
      setDragging(true);
      dragRef.current = { mode: "resize", handle, startRect: rect };
    },
    [rect, setCancelArmed],
  );

  const frameIsFull = coversBox(rect, boxW, boxH);
  // Reset goes all the way back to the uncropped picture, including a crop
  // made in an earlier visit — the old reset only re-framed the current view,
  // so once a crop was applied there was no way back to the full photo.
  const canReset = !frameIsFull || aspectId !== "free" || cropRect !== null;
  const changed = !frameIsFull || !sameCrop(cropRect, openedWith);

  const resetAll = useCallback(() => {
    setAspectId("free");
    setCancelArmed(false);
    if (boxRect) setRect(centeredRect(boxRect.w, boxRect.h, null));
    // Proposing "no crop" is the same kind of value Done proposes; the host's
    // live preview then shows the whole picture to frame against. Cancel
    // restores `openedWith` if the person backs out.
    if (cropRect !== null) onCropChange(null);
  }, [boxRect, cropRect, onCropChange, setCancelArmed]);

  // Cancel with nothing changed just closes. With changes, the first tap only
  // asks ("Discard?"), so a slipped thumb can't throw a careful crop away.
  const handleCancel = useCallback(() => {
    if (changed && !cancelArmed) {
      setCancelArmed(true);
      return;
    }
    setCancelArmed(false);
    if (!sameCrop(cropRect, openedWith)) onCropChange(openedWith);
    onClose();
  }, [changed, cancelArmed, setCancelArmed, cropRect, openedWith, onCropChange, onClose]);

  // No re-encode here anymore — just a state update. `rect` is in the CURRENT
  // box's pixels, and that box already shows whatever crop was committed
  // before (the live preview simulates it), so this rect is relative to that
  // already-cropped frame, not the original media. composeCropRect folds it
  // into cropRect to get one fraction of the true original — see crop-rect.ts.
  const handleConfirm = useCallback(() => {
    if (rect && boxRect && boxRect.w > 0 && boxRect.h > 0) {
      const inner: CropRect = {
        x: rect.x / boxRect.w,
        y: rect.y / boxRect.h,
        w: rect.w / boxRect.w,
        h: rect.h / boxRect.h,
      };
      const composed = composeCropRect(cropRect, inner);
      onCropChange(isCropNoop(composed) ? null : composed);
    }
    onClose();
  }, [rect, boxRect, cropRect, onCropChange, onClose]);

  // The back gesture keeps the crop (like Done), because a swipe is the
  // easiest thing to do by accident and the work shouldn't vanish with it.
  // Throwing it away is Cancel's job, and Cancel asks first.
  useOverlayHistory(true, handleConfirm);

  // What the finished picture will measure — a seller can see at a glance
  // whether a tight crop has left enough pixels for a sharp listing photo.
  let outputSize: string | null = null;
  if (rect && boxRect && naturalSize && boxRect.w > 0 && boxRect.h > 0) {
    const composed = composeCropRect(cropRect, {
      x: rect.x / boxRect.w,
      y: rect.y / boxRect.h,
      w: rect.w / boxRect.w,
      h: rect.h / boxRect.h,
    });
    outputSize = `${Math.round(composed.w * naturalSize.w)} × ${Math.round(composed.h * naturalSize.h)}`;
  }

  const corners: Handle[] = ["nw", "ne", "sw", "se"];
  const edges: Handle[] = ["n", "s", "w", "e"];
  const inside = HANDLE_HIT - HANDLE_OUT;

  return (
    <>
      {/* The crop surface is its own absolutely-positioned layer covering the
          media box exactly. It used to be a flex child BELOW the header, while
          the rect's numbers were measured against the full box — so the frame
          rendered offset downward and squashed. The sheet below sits above this
          surface's dimming. */}
      <div
        className="oak-motion-fade absolute z-40"
        style={{
          left: boxRect?.left ?? 0,
          top: boxRect?.top ?? 0,
          width: boxW,
          height: boxH,
          touchAction: "none",
        }}
      >
        {rect && boxRect && (
          <div
            onPointerDown={startMove}
            className="absolute"
            style={{
              left: rect.x,
              top: rect.y,
              width: rect.w,
              height: rect.h,
              // White line with a thin dark rim either side, so the frame
              // reads on a white wall as well as a black dress; outside it the
              // picture is dimmed hard enough to see what gets cut.
              boxShadow: [
                "inset 0 0 0 1px rgba(0,0,0,0.3)",
                "0 0 0 2px #fff",
                "0 0 0 3px rgba(0,0,0,0.3)",
                "0 0 0 9999px rgba(0,0,0,0.62)",
              ].join(", "),
              cursor: "move",
              touchAction: "none",
            }}
          >
            <div
              className="pointer-events-none absolute inset-0 transition-opacity duration-150"
              style={{ opacity: dragging ? 0.6 : 0 }}
            >
              <div className="absolute bottom-0 left-1/3 top-0 w-px bg-white" />
              <div className="absolute bottom-0 left-2/3 top-0 w-px bg-white" />
              <div className="absolute left-0 right-0 top-1/3 h-px bg-white" />
              <div className="absolute left-0 right-0 top-2/3 h-px bg-white" />
            </div>

            {/* Edges: a 48px strip along each side, between the corners, with a
                short bar in the middle so it's plain the side can be pulled. */}
            {edges.map((edge) => {
              const horizontal = edge === "n" || edge === "s";
              return (
                <div
                  key={edge}
                  onPointerDown={startResize(edge)}
                  aria-label={`Crop ${edge} edge`}
                  className="absolute flex items-center justify-center"
                  style={{
                    left: horizontal ? inside : edge === "w" ? -HANDLE_OUT : "auto",
                    right: horizontal ? inside : edge === "e" ? -HANDLE_OUT : "auto",
                    top: !horizontal ? inside : edge === "n" ? -HANDLE_OUT : "auto",
                    bottom: !horizontal ? inside : edge === "s" ? -HANDLE_OUT : "auto",
                    height: horizontal ? HANDLE_HIT : "auto",
                    width: horizontal ? "auto" : HANDLE_HIT,
                    cursor: horizontal ? "ns-resize" : "ew-resize",
                    touchAction: "none",
                    // Push the visible bar onto the frame line.
                    justifyContent:
                      edge === "w" ? "flex-start" : edge === "e" ? "flex-end" : "center",
                    alignItems: edge === "n" ? "flex-start" : edge === "s" ? "flex-end" : "center",
                    padding: HANDLE_OUT - 2,
                  }}
                >
                  <span
                    className="rounded-full bg-white"
                    style={{
                      width: horizontal ? 28 : 5,
                      height: horizontal ? 5 : 28,
                      boxShadow: "0 0 0 1px rgba(0,0,0,0.3)",
                    }}
                  />
                </div>
              );
            })}

            {corners.map((corner) => {
              const north = corner[0] === "n";
              const west = corner[1] === "w";
              return (
                <div
                  key={corner}
                  onPointerDown={startResize(corner)}
                  aria-label={`Crop ${corner} corner`}
                  className="absolute"
                  style={{
                    width: HANDLE_HIT,
                    height: HANDLE_HIT,
                    top: north ? -HANDLE_OUT : "auto",
                    bottom: north ? "auto" : -HANDLE_OUT,
                    left: west ? -HANDLE_OUT : "auto",
                    right: west ? "auto" : -HANDLE_OUT,
                    cursor: corner === "nw" || corner === "se" ? "nwse-resize" : "nesw-resize",
                    touchAction: "none",
                  }}
                >
                  {/* A thick L drawn just inside the corner, so it's whole on
                      screen even when the frame touches the screen edge. */}
                  <span
                    className="absolute"
                    style={{
                      width: 24,
                      height: 24,
                      top: north ? HANDLE_OUT - 2 : "auto",
                      bottom: north ? "auto" : HANDLE_OUT - 2,
                      left: west ? HANDLE_OUT - 2 : "auto",
                      right: west ? "auto" : HANDLE_OUT - 2,
                      borderTop: north ? "5px solid #fff" : "none",
                      borderBottom: north ? "none" : "5px solid #fff",
                      borderLeft: west ? "5px solid #fff" : "none",
                      borderRight: west ? "none" : "5px solid #fff",
                      filter: "drop-shadow(0 0 1px rgba(0,0,0,0.55))",
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Everything you press lives in one sheet at the bottom, under the
          thumb: Cancel far left (away from Done, and it asks before throwing
          work away), Reset and Done on the right, shapes underneath. Nothing
          floats over the picture you're framing. */}
      <div
        className="oak-motion-enter absolute inset-x-0 bottom-0 z-50 rounded-t-[22px] border-t border-white/10 text-white"
        style={{
          background: "#0E0E0F",
          paddingBottom: "env(safe-area-inset-bottom)",
          fontFamily: "'SF Pro', system-ui, sans-serif",
        }}
      >
        <div className="flex h-[60px] items-center gap-2 px-3">
          <button
            type="button"
            onClick={handleCancel}
            aria-label={cancelArmed ? "Tap again to discard crop" : "Cancel crop"}
            className="oak-motion-control flex h-11 items-center rounded-full px-3.5 text-[15px] font-semibold active:scale-95"
            style={{
              background: cancelArmed ? "#E5484D" : "rgba(255,255,255,0.10)",
              color: "#fff",
            }}
          >
            {cancelArmed ? "Discard?" : "Cancel"}
          </button>
          <span
            className="min-w-0 flex-1 truncate text-center text-[15px] font-semibold tabular-nums text-white/90"
            aria-live="polite"
          >
            {outputSize}
          </span>
          <button
            type="button"
            onClick={resetAll}
            disabled={!canReset}
            className="oak-motion-control flex h-11 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium text-white/85 active:scale-95 disabled:opacity-30"
          >
            <RotateCcw size={16} /> Reset
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!rect}
            className="oak-motion-control flex h-11 items-center gap-1.5 rounded-full bg-white pl-3.5 pr-4 text-[15px] font-semibold text-black active:scale-95 disabled:opacity-30"
          >
            <Check size={17} strokeWidth={2.5} /> Done
          </button>
        </div>

        <div
          className="oak-crop-presets flex scroll-px-3 gap-2 overflow-x-auto px-3 pb-3 pt-1"
          style={{ scrollbarWidth: "none" }}
          role="radiogroup"
          aria-label="Shape"
        >
          <style>{`.oak-crop-presets::-webkit-scrollbar { display: none; }`}</style>
          {ASPECT_PRESETS.map((preset) => {
            const selected = aspectId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={preset.aspect === null ? "Free" : `${preset.label} ${preset.id}`}
                onClick={() => applyAspect(preset.id)}
                className="oak-motion-control flex h-[72px] w-[66px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-[14px] active:scale-95"
                style={{
                  background: selected ? "#fff" : "rgba(255,255,255,0.08)",
                  color: selected ? "#000" : "#fff",
                }}
              >
                <AspectShape aspect={preset.aspect} />
                <span className="text-[14px] font-semibold leading-none">{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** The ratio drawn as a small rectangle in a 30px square, so the choices show
 *  their shape instead of asking people to read numbers. Free is dashed: any
 *  shape. Uses currentColor, so it flips with the tile's selected state. */
function AspectShape({ aspect }: { aspect: number | null }) {
  const max = 26;
  const w = aspect === null ? 22 : aspect >= 1 ? max : Math.round(max * aspect);
  const h = aspect === null ? 22 : aspect >= 1 ? Math.round(max / aspect) : max;
  return (
    <span className="flex h-[30px] w-[30px] items-center justify-center" aria-hidden>
      <span
        className="rounded-[3px]"
        style={{
          width: w,
          height: h,
          border: `2.5px ${aspect === null ? "dashed" : "solid"} currentColor`,
        }}
      />
    </span>
  );
}

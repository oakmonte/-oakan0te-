import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { X, Check, Undo2, Redo2, PenLine, Sparkles, Eraser, Trash2 } from "lucide-react";
import { useAfterShotLayers, type DrawStroke, type DrawLayer } from "@/lib/after-shot-layers";
import { StrokeShape } from "./StrokeShape";
import { GLASS_RIM, glassClear, glassDark } from "@/lib/liquid-glass";
import { useArmed } from "@/components/studio/use-armed";
import { useOverlayHistory } from "@/hooks/use-overlay-history";

// Big, fixed swatches rather than the old thin gradient strip: a 6px rainbow
// down the edge of the photo was hard to see and harder to land a thumb on, and
// the colour you'd picked only showed in a small knob. White and black first —
// the two people reach for most over a busy photo.
const SWATCHES = [
  { hex: "#ffffff", name: "White" },
  { hex: "#000000", name: "Black" },
  { hex: "#ff3b30", name: "Red" },
  { hex: "#ff9500", name: "Orange" },
  { hex: "#ffcc00", name: "Yellow" },
  { hex: "#34c759", name: "Green" },
  { hex: "#0a84ff", name: "Blue" },
  { hex: "#5e5ce6", name: "Indigo" },
  { hex: "#af52de", name: "Purple" },
  { hex: "#ff2d78", name: "Pink" },
  { hex: "#a2845e", name: "Tan" },
];

const BRUSH_WIDTHS = [
  { id: "thin", label: "Thin", value: 0.006 },
  { id: "medium", label: "Medium", value: 0.014 },
  { id: "thick", label: "Thick", value: 0.028 },
];

// Dot diameters for the size buttons, in the same 1 : 2.3 : 4.7 ratio as the
// widths themselves. The true on-screen widths (1-6px on a phone-sized photo)
// would all look like the same speck; this shows how they compare.
const SIZE_DOT_PX: Record<string, number> = { thin: 6, medium: 12, thick: 24 };

const BRUSH_STYLES = [
  { id: "pen", label: "Pen", Icon: PenLine },
  { id: "neon", label: "Neon", Icon: Sparkles },
  { id: "eraser", label: "Eraser", Icon: Eraser },
] as const;
type BrushStyleId = (typeof BRUSH_STYLES)[number]["id"];

// How close a pointer has to get to a stroke before the eraser takes it, as a
// multiple of the current brush width — so the thick eraser really does grab
// more than the thin one.
const ERASE_REACH = 1.2;

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Whole-stroke eraser (the Snapchat/Instagram behaviour) rather than a pixel
// eraser: strokes are stored as vector polylines, so rubbing out the middle of
// one would mean splitting it, and nothing downstream — including the bake — is
// set up for partial strokes.
function strokeIsHit(stroke: DrawStroke, x: number, y: number, reach: number) {
  const pts = stroke.points;
  if (pts.length === 1) return Math.hypot(pts[0][0] - x, pts[0][1] - y) <= reach;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    if (distanceToSegment(x, y, ax, ay, bx, by) <= reach) return true;
  }
  return false;
}

type DrawPanelProps = {
  open: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
};

export default function DrawPanel({ open, containerRef, onClose }: DrawPanelProps) {
  const { addLayer } = useAfterShotLayers();

  const [selectedColor, setSelectedColor] = useState(SWATCHES[0].hex);

  const [selectedWidthId, setSelectedWidthId] = useState(BRUSH_WIDTHS[1].id);
  const [brushStyle, setBrushStyle] = useState<BrushStyleId>("pen");
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<DrawStroke | null>(null);
  const isDrawingRef = useRef(false);

  // Snapshot-based history. Strokes are cheap and few, and snapshots make undo
  // and redo behave identically for drawing and for erasing — a per-action diff
  // would need two separate cases and get erase-then-undo subtly wrong.
  const [undoStack, setUndoStack] = useState<DrawStroke[][]>([]);
  const [redoStack, setRedoStack] = useState<DrawStroke[][]>([]);

  const activeWidth = BRUSH_WIDTHS.find((w) => w.id === selectedWidthId) ?? BRUSH_WIDTHS[1];

  // Live pixel size of the media box, and where it sits inside this panel. The
  // stroke overlay renders in raw px (no viewBox scaling), which is the only way
  // the line under your finger is exactly the line that gets stored. The panel
  // is not always the media box: the photo editor mounts it over the whole
  // screen, so the overlay is placed ON the box — drawn at the panel's corner
  // instead, every live stroke showed up offset by the box's own left/top.
  const rootRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ left: 0, top: 0, w: 0, h: 0 });
  useEffect(() => {
    if (!open) return;
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      const root = rootRef.current?.getBoundingClientRect();
      setBox({
        left: root ? r.left - root.left : 0,
        top: root ? r.top - root.top : 0,
        w: el.clientWidth,
        h: el.clientHeight,
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (rootRef.current) ro.observe(rootRef.current);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [open, containerRef]);

  // Both axes are measured against the box WIDTH, not width-then-height. Storing
  // y against height would make a circle come out an ellipse the moment the
  // stroke is confirmed, because the placed renderer and the bake both scale x
  // and y by canvas width — a square coordinate space is the one all three
  // stages agree on.
  const pointFromEvent = useCallback(
    (e: ReactPointerEvent): [number, number] | null => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return null;
      return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.width];
    },
    [containerRef],
  );

  const pushHistory = useCallback(() => {
    setUndoStack((prev) => [...prev, strokes]);
    setRedoStack([]);
  }, [strokes]);

  const eraseAt = useCallback(
    (point: [number, number]) => {
      const reach = activeWidth.value * ERASE_REACH;
      setStrokes((prev) => {
        const kept = prev.filter((s) => !strokeIsHit(s, point[0], point[1], reach));
        return kept.length === prev.length ? prev : kept;
      });
    },
    [activeWidth.value],
  );

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent) => {
      const point = pointFromEvent(e);
      if (!point) return;
      isDrawingRef.current = true;
      pushHistory();
      if (brushStyle === "eraser") {
        eraseAt(point);
        return;
      }
      setActiveStroke({
        points: [point],
        color: selectedColor,
        width: activeWidth.value,
        glow: brushStyle === "neon",
      });
    },
    [pointFromEvent, pushHistory, brushStyle, eraseAt, selectedColor, activeWidth.value],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent) => {
      if (!isDrawingRef.current) return;
      const point = pointFromEvent(e);
      if (!point) return;
      if (brushStyle === "eraser") {
        eraseAt(point);
        return;
      }
      setActiveStroke((prev) => (prev ? { ...prev, points: [...prev.points, point] } : prev));
    },
    [pointFromEvent, brushStyle, eraseAt],
  );

  const commitActiveStroke = useCallback(() => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    setActiveStroke((prev) => {
      // A single point is a dot — a tap, not a failed line. It used to be
      // dropped here, so tapping the canvas did nothing at all.
      if (prev && prev.points.length >= 1) setStrokes((s) => [...s, prev]);
      return null;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const restored = prev[prev.length - 1];
      setRedoStack((r) => [...r, strokes]);
      setStrokes(restored);
      return prev.slice(0, -1);
    });
  }, [strokes]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const restored = prev[prev.length - 1];
      setUndoStack((u) => [...u, strokes]);
      setStrokes(restored);
      return prev.slice(0, -1);
    });
  }, [strokes]);

  const buildLayerFromStrokes = useCallback(
    (allStrokes: DrawStroke[]): DrawLayer | null => {
      if (allStrokes.length === 0 || box.w === 0 || box.h === 0) return null;
      const allPoints = allStrokes.flatMap((s) => s.points);
      const xs = allPoints.map((p) => p[0]);
      const ys = allPoints.map((p) => p[1]);
      const centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
      const centerY = (Math.min(...ys) + Math.max(...ys)) / 2;

      const localStrokes: DrawStroke[] = allStrokes.map((s) => ({
        ...s,
        points: s.points.map(([x, y]) => [x - centerX, y - centerY] as [number, number]),
      }));

      return {
        id: `draw-${Date.now()}`,
        kind: "draw",
        x: centerX,
        // Stroke coords are in width-units; BaseLayer.y is a fraction of HEIGHT
        // (LayerOverlay positions with top: y%), so convert on the way out.
        y: (centerY * box.w) / box.h,
        scale: 1,
        rotation: 0,
        zIndex: 0,
        strokes: localStrokes,
      };
    },
    [box],
  );

  const reset = useCallback(() => {
    setStrokes([]);
    setActiveStroke(null);
    setUndoStack([]);
    setRedoStack([]);
    isDrawingRef.current = false;
  }, []);

  const handleCancel = useCallback(() => {
    reset();
    onClose();
  }, [reset, onClose]);

  const handleConfirm = useCallback(() => {
    const layer = buildLayerFromStrokes(strokes);
    if (layer) addLayer(layer);
    reset();
    onClose();
  }, [strokes, buildLayerFromStrokes, addLayer, reset, onClose]);

  // Clear all is undoable (it's one history step), but still takes two taps.
  const handleClearAll = useCallback(() => {
    if (strokes.length === 0) return;
    pushHistory();
    setStrokes([]);
  }, [strokes.length, pushHistory]);

  // The back gesture keeps the drawing, like Done: a stray swipe must never be
  // what throws strokes away.
  useOverlayHistory(open, handleConfirm);

  const [clearArmed, setClearArmed] = useArmed();
  const [discardArmed, setDiscardArmed] = useArmed();

  const renderedStrokes = activeStroke ? [...strokes, activeStroke] : strokes;

  if (!open) return null;

  const isEraser = brushStyle === "eraser";
  const hasStrokes = strokes.length > 0;

  return (
    <div
      ref={rootRef}
      className="oak-motion-fade absolute inset-0 z-40"
      style={{ fontFamily: "'SF Pro', system-ui, sans-serif" }}
    >
      {/* Pointer capture surface: the whole panel, so a stroke can start right
          at the photo's edge. pointFromEvent measures against containerRef, and
          the SVG below is placed exactly on that box, so both agree. */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={commitActiveStroke}
        onPointerCancel={commitActiveStroke}
        onPointerLeave={commitActiveStroke}
        className="absolute inset-0"
        style={{ touchAction: "none", cursor: "crosshair" }}
      >
        {/* Raw px user units — no viewBox. The previous version scaled a 0-1
            viewBox to the box AND set vector-effect="non-scaling-stroke", which
            together meant stroke-width 0.014 was read as 0.014 SCREEN px: every
            stroke painted zero visible pixels. */}
        <svg
          data-draw-surface=""
          className="absolute pointer-events-none overflow-visible"
          style={{ left: box.left, top: box.top, width: box.w, height: box.h }}
        >
          {renderedStrokes.map((stroke, i) => (
            <StrokeShape key={i} stroke={stroke} scale={box.w} />
          ))}
        </svg>
      </div>

      {/* Top bar floats over the canvas; the row itself lets touches through
          so you can still draw between its buttons. Leaving and wiping are
          up here, away from the controls used mid-drawing, and both take two
          taps once there's something to lose. */}
      <div
        className="oak-motion-enter absolute top-0 left-0 right-0 flex items-center justify-between gap-2 px-3 pt-[calc(env(safe-area-inset-top)+10px)]"
        style={{ pointerEvents: "none" }}
      >
        <button
          type="button"
          onClick={() => {
            if (!hasStrokes) return handleCancel();
            if (!discardArmed) return setDiscardArmed(true);
            setDiscardArmed(false);
            handleCancel();
          }}
          aria-label={discardArmed ? "Tap again to discard drawing" : "Cancel draw"}
          className={`relative oak-motion-control flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-2.5 text-[15px] font-semibold text-white active:scale-95 ${discardArmed ? "" : GLASS_RIM}`}
          style={{
            ...(discardArmed ? { background: "#E5484D" } : glassClear),
            pointerEvents: "auto",
          }}
        >
          <X size={20} />
          {discardArmed && <span className="pr-1">Discard?</span>}
        </button>

        <button
          type="button"
          onClick={() => {
            if (!clearArmed) return setClearArmed(true);
            setClearArmed(false);
            handleClearAll();
          }}
          disabled={!hasStrokes}
          aria-label={clearArmed ? "Tap again to clear all" : "Clear all"}
          className={`relative oak-motion-control flex h-11 items-center gap-1.5 rounded-full px-4 text-[15px] font-semibold active:scale-95 disabled:opacity-40 ${clearArmed ? "" : GLASS_RIM}`}
          style={{
            ...(clearArmed ? { background: "#E5484D" } : glassClear),
            color: clearArmed ? "#fff" : "#FF8A8A",
            pointerEvents: "auto",
          }}
        >
          <Trash2 size={17} />
          {clearArmed ? "Clear all?" : "Clear"}
        </button>

        <button
          type="button"
          onClick={handleConfirm}
          className="oak-motion-control flex h-11 items-center gap-1.5 rounded-full bg-white pl-3.5 pr-4 text-[15px] font-semibold text-black active:scale-95"
          style={{ pointerEvents: "auto", boxShadow: "0 4px 14px rgba(0,0,0,0.3)" }}
        >
          <Check size={17} strokeWidth={2.5} /> Done
        </button>
      </div>

      {/* Bottom dock, in thumb reach: colour, brush, then size and Undo on the
          lowest row — the two things touched between almost every stroke. */}
      <div
        className="oak-motion-enter absolute left-0 right-0 bottom-0 z-30 px-3"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)", pointerEvents: "none" }}
      >
        <div
          className={`relative rounded-[26px] px-3 pt-2.5 pb-3 text-white ${GLASS_RIM}`}
          style={{ ...glassDark, pointerEvents: "auto" }}
        >
          {/* Swatches. Picking one while erasing goes back to the pen — that's
              what anyone tapping a colour means. */}
          <div
            role="radiogroup"
            aria-label="Colour"
            className="-mx-3 flex gap-2.5 overflow-x-auto px-3 py-1.5 [&::-webkit-scrollbar]:hidden"
            style={{ opacity: isEraser ? 0.45 : 1 }}
          >
            {SWATCHES.map((c) => {
              const selected = !isEraser && selectedColor === c.hex;
              return (
                <button
                  key={c.hex}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={c.name}
                  onClick={() => {
                    setSelectedColor(c.hex);
                    if (isEraser) setBrushStyle("pen");
                  }}
                  className="oak-motion-control h-11 w-11 shrink-0 rounded-full active:scale-90"
                  style={{
                    background: c.hex,
                    boxShadow: selected
                      ? "0 0 0 3px rgba(14,14,15,0.9), 0 0 0 6px #fff"
                      : "inset 0 0 0 1.5px rgba(255,255,255,0.35)",
                    transform: selected ? "scale(0.86)" : undefined,
                  }}
                />
              );
            })}
          </div>

          <div role="radiogroup" aria-label="Brush" className="mt-2 grid grid-cols-3 gap-2">
            {BRUSH_STYLES.map(({ id, label, Icon }) => {
              const selected = brushStyle === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setBrushStyle(id)}
                  className="oak-motion-control flex h-11 items-center justify-center gap-1.5 rounded-full text-[15px] font-semibold active:scale-95"
                  style={{
                    background: selected ? "#fff" : "rgba(255,255,255,0.10)",
                    color: selected ? "#000" : "#fff",
                  }}
                >
                  <Icon size={17} />
                  {label}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center gap-2">
            <div role="radiogroup" aria-label="Brush size" className="flex items-center gap-1.5">
              {BRUSH_WIDTHS.map((w) => {
                const selected = selectedWidthId === w.id;
                const dot = SIZE_DOT_PX[w.id] ?? 12;
                const ink = isEraser ? "rgba(255,255,255,0.85)" : selectedColor;
                return (
                  <button
                    key={w.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`${w.label} brush`}
                    onClick={() => setSelectedWidthId(w.id)}
                    className="oak-motion-control flex h-11 w-11 shrink-0 items-center justify-center rounded-full active:scale-90"
                    style={{
                      background: selected ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.06)",
                      boxShadow: selected ? "inset 0 0 0 2px #fff" : undefined,
                    }}
                  >
                    {/* The dot is the brush: its size, your colour, and the
                        neon glow when neon is on. */}
                    <span
                      className="rounded-full"
                      style={{
                        width: dot,
                        height: dot,
                        background: isEraser ? "transparent" : ink,
                        border: isEraser ? "2px dashed rgba(255,255,255,0.85)" : undefined,
                        boxShadow:
                          brushStyle === "neon"
                            ? `0 0 ${dot * 0.6 + 4}px ${ink}`
                            : "0 0 0 1px rgba(255,255,255,0.4)",
                      }}
                    />
                  </button>
                );
              })}
            </div>

            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={handleRedo}
                aria-label="Redo"
                disabled={redoStack.length === 0}
                className="oak-motion-control flex h-11 w-11 items-center justify-center rounded-full bg-white/10 active:scale-90 disabled:opacity-30"
              >
                <Redo2 size={19} />
              </button>
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                className="oak-motion-control flex h-11 items-center gap-1.5 rounded-full bg-white/15 pl-3.5 pr-4 text-[15px] font-semibold active:scale-95 disabled:opacity-30"
              >
                <Undo2 size={18} /> Undo
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

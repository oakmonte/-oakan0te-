import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";

/** Full-screen step between picking a store logo and uploading it: choose a
 *  frame (circle, rounded, square, wide for a wordmark, or "as is" -- no frame,
 *  the logo's own outline, for SVGs and transparent cut-outs), drag and zoom the
 *  picture inside it, set how round the corners are and what fills behind
 *  it. The result is baked into a transparent PNG, so the logo looks the way
 *  its owner framed it everywhere it appears -- the storefront header shows
 *  it as-is, with no chip of its own around it.
 *
 *  Hand-rolled like AvatarCropper (one gesture surface, one canvas draw);
 *  bunfig's release-age guard makes a crop dependency a conversation. */

type Shape = "circle" | "rounded" | "square" | "wide" | "free";
type Pt = { x: number; y: number };

const SHAPES: { id: Shape; label: string }[] = [
  { id: "circle", label: "Circle" },
  { id: "rounded", label: "Rounded" },
  { id: "square", label: "Square" },
  { id: "wide", label: "Wide" },
  // No container: the frame takes the picture's own proportions with square
  // corners, so a transparent PNG or an SVG keeps its own outline.
  { id: "free", label: "As is" },
];
const WIDE_RATIO = 2.5;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 6;
// Long side of the exported PNG.
const OUTPUT_PX = 900;
// Oakmonte blue: the selected option, the sliders, the frame outline, Done.
const BLUE = "#2151f5";

const BACKGROUNDS: { id: string; label: string }[] = [
  { id: "none", label: "None" },
  { id: "#ffffff", label: "White" },
  { id: "#000000", label: "Black" },
];

export function LogoEditor({
  file,
  onCancel,
  onDone,
}: {
  /** The picture to frame: the store's current logo when re-framing, or
   *  null to start empty (the Choose photo button inside picks one). */
  file: File | null;
  onCancel: () => void;
  /** The framed logo, as a PNG file ready for the normal upload path. */
  onDone: (file: File) => void;
}) {
  // What's being framed; Change photo swaps it without leaving the editor.
  const [current, setCurrent] = useState<File | null>(file);
  const [src, setSrc] = useState<string | null>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [stage, setStage] = useState(300);
  const [shape, setShape] = useState<Shape>("rounded");
  // Corner roundness for Rounded and Wide, as a share of the short side.
  const [corners, setCorners] = useState(0.22);
  const [background, setBackground] = useState("none");
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Pt>({ x: 0, y: 0 });
  const [failed, setFailed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, Pt>());
  const gesture = useRef<{ dist: number; zoom: number } | null>(null);

  useEffect(() => {
    if (!current) return setSrc(null);
    const url = URL.createObjectURL(current);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [current]);

  function pickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const next = e.target.files?.[0];
    e.target.value = "";
    if (!next) return;
    setNatural(null);
    setFailed(false);
    setOffset({ x: 0, y: 0 });
    setCurrent(next);
  }

  useEffect(() => {
    const measure = () => setStage(Math.min(window.innerWidth - 48, 340));
    measure();
    window.addEventListener("resize", measure);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("resize", measure);
      document.body.style.overflow = prev;
    };
  }, []);

  // The frame on screen.
  const aspect = natural ? natural.w / natural.h : 1;
  const fw = shape === "free" && aspect < 1 ? Math.round(stage * aspect) : stage;
  const fh =
    shape === "wide"
      ? Math.round(stage / WIDE_RATIO)
      : shape === "free" && aspect >= 1
        ? Math.round(stage / aspect)
        : stage;
  const radius =
    shape === "circle"
      ? Math.min(fw, fh) / 2
      : shape === "square" || shape === "free"
        ? 0
        : corners * Math.min(fw, fh);

  // Zoom 1 = the whole picture fits inside the frame ("contain").
  const base = natural ? Math.min(fw / natural.w, fh / natural.h) : 1;
  const dw = natural ? natural.w * base * zoom : fw;
  const dh = natural ? natural.h * base * zoom : fh;
  // The zoom at which the picture just covers the frame.
  const coverZoom = natural ? Math.max(fw / natural.w, fh / natural.h) / base : 1;

  // Keep the picture's centre inside the frame so it can't be lost off-stage.
  function clamp(o: Pt, w = dw, h = dh): Pt {
    const mx = Math.max(fw, w) / 2;
    const my = Math.max(fh, h) / 2;
    return { x: Math.min(mx, Math.max(-mx, o.x)), y: Math.min(my, Math.max(-my, o.y)) };
  }

  function applyZoom(z: number) {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
    setZoom(next);
    if (natural) setOffset((o) => clamp(o, natural.w * base * next, natural.h * base * next));
  }

  function chooseShape(next: Shape) {
    setShape(next);
    setOffset({ x: 0, y: 0 });
    // As is: the whole picture, edge to edge in its own outline.
    if (next === "free") setZoom(1);
  }

  function onLoad(w: number, h: number) {
    setNatural({ w, h });
    // An SVG is almost always a logo drawn on nothing: it starts As is, so
    // its own shape shows. A wordmark (much wider than tall) starts Wide and
    // whole; anything squarer starts Rounded, filling the frame.
    if (current?.type === "image/svg+xml") {
      setShape("free");
      setZoom(1);
    } else if (w / h >= 2) {
      setShape("wide");
      setZoom(1);
    } else {
      setShape("rounded");
      const b = Math.min(stage / w, stage / h);
      setZoom(Math.max(stage / w, stage / h) / b);
    }
  }

  function onPointerDown(e: React.PointerEvent) {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom };
    }
  }

  function onPointerMove(e: React.PointerEvent) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, cur);
    if (pointers.current.size === 1) {
      setOffset((o) => clamp({ x: o.x + cur.x - prev.x, y: o.y + cur.y - prev.y }));
    } else if (pointers.current.size === 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      applyZoom((gesture.current.zoom * dist) / gesture.current.dist);
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) gesture.current = null;
  }

  function finish() {
    const img = imgRef.current;
    if (!img || !natural) return;
    setExporting(true);
    const k = OUTPUT_PX / Math.max(fw, fh);
    const W = Math.round(fw * k);
    const H = Math.round(fh * k);
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setExporting(false);
      return;
    }
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, radius * k);
    ctx.clip();
    if (background !== "none") {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      img,
      (fw / 2 - dw / 2 + offset.x) * k,
      (fh / 2 - dh / 2 + offset.y) * k,
      dw * k,
      dh * k,
    );
    canvas.toBlob((blob) => {
      setExporting(false);
      if (blob) onDone(new File([blob], "logo.png", { type: "image/png" }));
    }, "image/png");
  }

  // The framed logo at a given scale: the stage's frame and the header
  // previews below draw the same thing, so what you see is what's saved.
  function framed(scale: number, extra?: CSSProperties) {
    return (
      <div
        className="relative shrink-0 overflow-hidden"
        style={{
          width: fw * scale,
          height: fh * scale,
          borderRadius: radius * scale,
          background: background === "none" ? undefined : background,
          ...extra,
        }}
      >
        {src && natural && (
          <img
            src={src}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none"
            style={{
              width: dw * scale,
              height: dh * scale,
              left: (fw / 2 - dw / 2 + offset.x) * scale,
              top: (fh / 2 - dh / 2 + offset.y) * scale,
            }}
          />
        )}
      </div>
    );
  }

  if (typeof document === "undefined") return null;
  const previewScale = 52 / fh;
  const showCorners = shape === "rounded" || shape === "wide";

  return createPortal(
    <div className="fixed inset-0 z-[130] flex flex-col bg-[#0b0b0c] text-white">
      <div
        className="flex shrink-0 items-center justify-between px-4"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 14px)", paddingBottom: 8 }}
      >
        <button type="button" onClick={onCancel} className="py-2 text-[17px] text-white/75">
          Cancel
        </button>
        <p className="text-[18px] font-semibold">Store logo</p>
        <button
          type="button"
          onClick={finish}
          disabled={!natural || exporting}
          className="h-10 rounded-full px-5 text-[16px] font-semibold text-white active:scale-95 disabled:opacity-40"
          style={{ background: BLUE }}
        >
          {exporting ? "Saving…" : "Done"}
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {/* Stage: drag to move, pinch / wheel / slider to zoom. The picture
            shows faintly outside the frame so there's something to aim with. */}
        <div
          className="relative flex shrink-0 touch-none select-none items-center justify-center overflow-hidden"
          style={{ height: stage + 56 }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={(e) => applyZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))}
        >
          {!current ? (
            <button
              type="button"
              onClick={() => pickerRef.current?.click()}
              className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-10 py-12 text-[16px] font-semibold text-white"
              style={{ borderColor: BLUE }}
            >
              Choose a photo
            </button>
          ) : failed ? (
            <p className="px-8 text-center text-sm text-white/60">
              This picture can&rsquo;t be opened here. Try a different one.
            </p>
          ) : (
            src && (
              <>
                <img
                  ref={imgRef}
                  src={src}
                  alt=""
                  draggable={false}
                  onLoad={(e) =>
                    onLoad(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
                  }
                  onError={() => setFailed(true)}
                  className="pointer-events-none absolute max-w-none opacity-25"
                  style={{
                    width: dw,
                    height: dh,
                    left: `calc(50% - ${dw / 2}px + ${offset.x}px)`,
                    top: `calc(50% - ${dh / 2}px + ${offset.y}px)`,
                    visibility: natural ? "visible" : "hidden",
                  }}
                />
                {framed(1, { boxShadow: `0 0 0 2.5px ${BLUE}` })}
              </>
            )
          )}
        </div>

        <div
          className="mx-auto flex w-full max-w-md flex-col gap-8 px-5 pt-2"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 24px)" }}
        >
          {/* A new picture from the gallery, framed right here. */}
          <input
            ref={pickerRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={pickPhoto}
          />
          {current && (
            <button
              type="button"
              onClick={() => pickerRef.current?.click()}
              className="flex h-[52px] w-full items-center justify-center rounded-full bg-white/10 text-[17px] font-semibold text-white active:scale-[0.98] hover:bg-white/15"
            >
              Change photo
            </button>
          )}
          <div>
            <p className="mb-3 text-[17px] font-semibold">Size</p>
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              value={zoom}
              onChange={(e) => applyZoom(Number(e.target.value))}
              aria-label="Zoom"
              className="h-2 w-full"
              style={{ accentColor: BLUE }}
              disabled={!natural}
            />
            <div className="mt-3 flex justify-between gap-3">
              <button
                type="button"
                onClick={() => applyZoom(1)}
                className="h-10 rounded-full border border-white/20 px-4 text-[15px] text-white/85 active:scale-95"
              >
                Fit whole logo
              </button>
              <button
                type="button"
                onClick={() => applyZoom(coverZoom)}
                className="h-10 rounded-full border border-white/20 px-4 text-[15px] text-white/85 active:scale-95"
              >
                Fill the frame
              </button>
            </div>
          </div>

          <div>
            <p className="mb-3 text-[17px] font-semibold">Frame</p>
            <div className="grid grid-cols-5 gap-2">
              {SHAPES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => chooseShape(s.id)}
                  aria-pressed={shape === s.id}
                  className={`flex flex-col items-center gap-2.5 rounded-2xl border-2 py-4 text-[14px] font-medium transition-colors active:scale-[0.97] ${
                    shape === s.id ? "text-white" : "border-white/15 text-white/70"
                  }`}
                  style={
                    shape === s.id ? { borderColor: BLUE, background: `${BLUE}26` } : undefined
                  }
                >
                  <span
                    className={`block border-2 border-current ${s.id === "free" ? "border-dashed" : ""}`}
                    style={{
                      width: s.id === "wide" ? 38 : 26,
                      height: s.id === "wide" ? 16 : 26,
                      borderRadius: s.id === "circle" ? 999 : s.id === "square" ? 2 : 7,
                      color: shape === s.id ? BLUE : undefined,
                    }}
                  />
                  {s.label}
                </button>
              ))}
            </div>

            {showCorners && (
              <label className="mt-5 block">
                <span className="text-[15px] text-white/75">Corners</span>
                <input
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.01}
                  value={corners}
                  onChange={(e) => setCorners(Number(e.target.value))}
                  className="mt-3 h-2 w-full"
                  style={{ accentColor: BLUE }}
                />
              </label>
            )}
          </div>

          <div>
            <p className="text-[17px] font-semibold">Background</p>
            <p className="mt-1 text-[14px] leading-snug text-white/55">
              Fills behind the logo, where it&rsquo;s transparent or doesn&rsquo;t reach the edges.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              {BACKGROUNDS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setBackground(b.id)}
                  aria-pressed={background === b.id}
                  className={`flex h-11 items-center gap-2.5 rounded-full border-2 px-4 text-[15px] ${
                    background === b.id ? "text-white" : "border-white/15 text-white/75"
                  }`}
                  style={
                    background === b.id ? { borderColor: BLUE, background: `${BLUE}26` } : undefined
                  }
                >
                  <span
                    className="h-5 w-5 rounded-full border border-white/40"
                    style={{
                      background:
                        b.id === "none"
                          ? "repeating-conic-gradient(#777 0 25%, #333 0 50%) 50% / 8px 8px"
                          : b.id,
                    }}
                  />
                  {b.label}
                  {background === b.id && <Check size={16} color={BLUE} strokeWidth={3} />}
                </button>
              ))}
              {/* Any colour: the native picker, behind a swatch. */}
              <label
                className={`flex h-11 cursor-pointer items-center gap-2.5 rounded-full border-2 px-4 text-[15px] ${
                  !BACKGROUNDS.some((b) => b.id === background)
                    ? "text-white"
                    : "border-white/15 text-white/75"
                }`}
                style={
                  !BACKGROUNDS.some((b) => b.id === background)
                    ? { borderColor: BLUE, background: `${BLUE}26` }
                    : undefined
                }
              >
                <span
                  className="h-5 w-5 rounded-full border border-white/40"
                  style={{
                    background: BACKGROUNDS.some((b) => b.id === background)
                      ? "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)"
                      : background,
                  }}
                />
                Custom
                <input
                  type="color"
                  className="sr-only"
                  value={BACKGROUNDS.some((b) => b.id === background) ? "#c8a96a" : background}
                  onChange={(e) => setBackground(e.target.value)}
                />
              </label>
            </div>
          </div>

          {/* How it reads in a storefront header, on a light and a dark page. */}
          <div>
            <p className="mb-3 text-[17px] font-semibold">On your storefront</p>
            <div className="grid grid-cols-2 gap-2.5">
              {(["#f4f4f5", "#0f0f10"] as const).map((ground) => (
                <div
                  key={ground}
                  className="flex h-20 items-center rounded-2xl border border-white/20 px-4"
                  style={{ background: ground }}
                >
                  {natural && framed(previewScale)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

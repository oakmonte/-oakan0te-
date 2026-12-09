import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  Keyboard,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  useAfterShotLayers,
  TEXT_LAYER_WIDTH_FRACTION,
  TEXT_LAYER_LINE_HEIGHT,
  TEXT_LAYER_BOX_PAD_X,
  TEXT_LAYER_BOX_PAD_Y,
  TEXT_LAYER_BOX_RADIUS,
  TEXT_LAYER_SHADOW_BLUR,
  TEXT_LAYER_SHADOW_OFFSET_Y,
  TEXT_LAYER_SHADOW_COLOR,
  type TextLayer,
} from "@/lib/after-shot-layers";
import { useVisibleViewport } from "@/hooks/use-visible-viewport";
import { useLockedViewport } from "@/hooks/use-locked-viewport";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { blockedContentMessage, findBlockedContent } from "@/lib/content-policy";
import { GLASS_RIM, glassClear } from "@/lib/liquid-glass";
import { StudioSlider } from "@/components/studio/controls";
import { useArmed } from "@/components/studio/use-armed";

// The text tool of the after-shot editor, the photo editor and the legacy video
// editor: type a caption straight onto the picture, at the size and wrap width
// it will have once placed, then style it.
//
// The bottom of the screen is EITHER the keyboard OR one style panel, never
// both. Typing gets the keyboard; Font / Colour / Style put it away and show
// their choices where it was, full size. Squeezing a font row, a colour row and
// a slider in above a keyboard is what left the old toolbar as a row of
// unlabelled icons over ~44px chips, with the caption itself crushed in between.
//
// Where things sit, and why:
//   - Done lives low, beside the tabs, under the thumb. Tapping the picture
//     outside the caption, or the back gesture, also places it.
//   - Cancel (top left) and Delete (top right, only for a caption that already
//     exists) are as far from Done as the screen allows, and both take two taps
//     whenever there's something to lose.

// Every entry has to look genuinely different from its neighbours, so each stack
// leads with a face that actually ships on iOS/Android/Windows and falls back
// through the same visual class rather than to a generic sans (which is how the
// old list ended up with two presets rendering identically).
const FONTS = [
  { id: "system", label: "Classic", css: "'SF Pro', system-ui, -apple-system, sans-serif" },
  { id: "serif", label: "Elegance", css: "Georgia, 'Times New Roman', Times, serif" },
  {
    id: "display",
    label: "Retro",
    css: "Impact, Haettenschweiler, 'Arial Narrow Bold', sans-serif",
  },
  { id: "mono", label: "Neon", css: "'SF Mono', Menlo, Consolas, 'Courier New', monospace" },
  { id: "comic", label: "Comic", css: "'Comic Sans MS', 'Chalkboard SE', cursive" },
  {
    id: "script",
    label: "Script",
    css: "'Snell Roundhand', 'Brush Script MT', 'Segoe Script', cursive",
  },
  { id: "slab", label: "Slab", css: "Rockwell, 'Courier Bold', 'Roboto Slab', Georgia, serif" },
  {
    id: "condensed",
    label: "Tall",
    css: "'Arial Narrow', 'Helvetica Neue Condensed', 'Roboto Condensed', sans-serif",
  },
  { id: "rounded", label: "Round", css: "'SF Pro Rounded', 'Trebuchet MS', Verdana, sans-serif" },
  {
    id: "typewriter",
    label: "Type",
    css: "'American Typewriter', 'Courier New', Courier, monospace",
  },
  { id: "elegant", label: "Book", css: "Palatino, 'Palatino Linotype', 'Book Antiqua', serif" },
  {
    id: "marker",
    label: "Marker",
    css: "'Bradley Hand', 'Ink Free', 'Segoe Print', 'Comic Sans MS', cursive",
  },
  {
    id: "wide",
    label: "Wide",
    css: "'Avenir Next', Futura, 'Century Gothic', 'Trebuchet MS', sans-serif",
  },
  { id: "grotesk", label: "Grotesk", css: "'Helvetica Neue', Helvetica, Arial, sans-serif" },
];

const COLORS = [
  "#ffffff",
  "#000000",
  "#ff3b30",
  "#ff9500",
  "#ffcc00",
  "#34c759",
  "#0a9396",
  "#0a84ff",
  "#3f51b5",
  "#af52de",
];
const COLOR_NAMES: Record<string, string> = {
  "#ffffff": "White",
  "#000000": "Black",
  "#ff3b30": "Red",
  "#ff9500": "Orange",
  "#ffcc00": "Yellow",
  "#34c759": "Green",
  "#0a9396": "Teal",
  "#0a84ff": "Blue",
  "#3f51b5": "Indigo",
  "#af52de": "Purple",
};
const BOX_COLOR = "rgba(0,0,0,0.55)";
const MIN_FONT_SIZE = 16;
const MAX_FONT_SIZE = 72;
const DEFAULT_FONT_SIZE = 32;
const WEIGHT_LEVELS = [400, 600, 700, 800, 900];
const WEIGHT_NAMES = ["Regular", "Semibold", "Bold", "Extra bold", "Heavy"];
const FALLBACK_BOX_WIDTH = 375; // used only if containerRef isn't measurable yet — shouldn't normally hit

const SHEET_BG = "#0E0E0F";
const DANGER = "#E5484D";
/** Something photo-toned for the Plain / Box previews to sit on, so white text
 *  and black text both show — a preview on the sheet's near-black would hide
 *  half the palette. */
const PREVIEW_STAGE = "linear-gradient(135deg, #a89382 0%, #6d6582 100%)";

const ALIGNS: { id: TextLayer["align"]; label: string; icon: typeof AlignLeft }[] = [
  { id: "left", label: "Left", icon: AlignLeft },
  { id: "center", label: "Centre", icon: AlignCenter },
  { id: "right", label: "Right", icon: AlignRight },
];

type Tab = "type" | "font" | "colour" | "style";

type TextPanelProps = {
  open: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  editingLayerId: string | null; // null = creating a new layer; a real id = editing that existing layer
  onClose: () => void;
};

/** Everything about the caption the panel edits, in the panel's own units
 *  (font size in screen px). Converted to a TextLayer only on Done. */
type Draft = {
  content: string;
  fontId: string;
  color: string;
  fontSize: number;
  align: TextLayer["align"];
  boxOn: boolean;
  weightLevel: number;
  rotation: number;
};

const BLANK_DRAFT: Draft = {
  content: "",
  fontId: FONTS[0].id,
  color: COLORS[0],
  fontSize: DEFAULT_FONT_SIZE,
  align: "center",
  boxOn: false,
  weightLevel: 0,
  rotation: 0,
};

function draftFromLayer(layer: TextLayer, boxWidth: number): Draft {
  const weightLevel = WEIGHT_LEVELS.indexOf(layer.fontWeight);
  return {
    content: layer.content,
    fontId: FONTS.find((f) => f.css === layer.font)?.id ?? FONTS[0].id,
    color: layer.color,
    fontSize: Math.round(layer.fontSize * boxWidth) || DEFAULT_FONT_SIZE,
    align: layer.align,
    boxOn: layer.boxColor !== null,
    weightLevel: weightLevel === -1 ? 0 : weightLevel,
    rotation: layer.rotation,
  };
}

function sameDraft(a: Draft, b: Draft) {
  return (
    a.content === b.content &&
    a.fontId === b.fontId &&
    a.color === b.color &&
    a.fontSize === b.fontSize &&
    a.align === b.align &&
    a.boxOn === b.boxOn &&
    a.weightLevel === b.weightLevel &&
    a.rotation === b.rotation
  );
}

function fontOf(id: string) {
  return FONTS.find((f) => f.id === id) ?? FONTS[0];
}

/** Whether a check mark drawn on this colour should be black rather than white. */
function isLightColor(hex: string) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return l > 0.4;
}

/** Rotation as people read it: -180..180 rather than however many turns a
 *  pinch wound it through. */
function normalizeAngle(deg: number) {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}

export default function TextPanel(props: TextPanelProps) {
  if (!props.open) return null;
  // Mounted only while open, so its keyboard, viewport and history hooks are
  // scoped to the panel actually being on screen. Keyed by the caption so that
  // switching which one is being edited starts a fresh draft.
  return <TextComposer key={props.editingLayerId ?? "new"} {...props} />;
}

function TextComposer({ containerRef, editingLayerId, onClose }: TextPanelProps) {
  // The host routes lock the viewport too; the lock is ref-counted, so this
  // only matters if the panel is ever hosted somewhere that doesn't.
  useLockedViewport();
  const { layers, addLayer, updateLayer, removeLayer } = useAfterShotLayers();

  // The panel sizes itself to the slice of screen the keyboard leaves free, which
  // is what stops the browser from pushing the page up to make room for it. See
  // use-visible-viewport.ts for why one signal isn't enough across browsers.
  //
  // This panel is deliberately a sibling of the media box, not a child of it:
  // the media box carries transform: translateY(-50%), and a transformed ancestor
  // becomes the containing block for fixed/absolute descendants, so nothing
  // rendered inside it can ever anchor itself to the screen.
  const viewport = useVisibleViewport(true);
  const keyboardUp = viewport.keyboardHeight > 0;

  // The caption being edited, as it was when the panel opened. Read once: from
  // here on the draft is what changes, and the layer stays untouched until Done.
  const [editing] = useState<TextLayer | null>(() => {
    if (!editingLayerId) return null;
    const found = layers.find((l) => l.id === editingLayerId);
    return found?.kind === "text" ? found : null;
  });

  const [draft, setDraft] = useState<Draft>(BLANK_DRAFT);
  const [initial, setInitial] = useState<Draft>(BLANK_DRAFT);
  const [boxWidth, setBoxWidth] = useState(FALLBACK_BOX_WIDTH);
  const [tab, setTab] = useState<Tab>("type");
  const patch = useCallback((p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p })), []);

  // Recomputed as they type so the reason appears with the character that
  // caused it, not after they've tried to leave.
  const blocked = useMemo(() => findBlockedContent(draft.content), [draft.content]);

  const activeFont = fontOf(draft.fontId);
  const fontWeight = WEIGHT_LEVELS[draft.weightLevel];
  const committedRef = useRef(false); // guards against double-commit (two triggers firing together)
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Compose at the exact width the placed layer will wrap at, so the text
  // doesn't reflow the moment you tap away.
  const composeWidth = Math.round(boxWidth * TEXT_LAYER_WIDTH_FRACTION);

  // Fill the draft from the caption being edited before the first paint, at the
  // media box's real width — TextLayer.fontSize is a fraction of that width,
  // so the fallback width would restore the size several percent off.
  useLayoutEffect(() => {
    const width = containerRef.current?.clientWidth || FALLBACK_BOX_WIDTH;
    setBoxWidth(width);
    if (editing) {
      const restored = draftFromLayer(editing, width);
      setDraft(restored);
      setInitial(restored);
    }
  }, [containerRef, editing]);

  // Track the media box's width as it changes (rotation, a resized window).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setBoxWidth(el.clientWidth || FALLBACK_BOX_WIDTH);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [containerRef]);

  // preventScroll is the other half of the keyboard fix: a plain focus() (and
  // autoFocus, which is what this replaces) asks the browser to scroll the
  // field into view, and that scroll is what drags the page up when the
  // keyboard slides in.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (!el.isConnected) return;
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
  }, []);

  // Auto-grow: the textarea is always exactly as tall as its content, so it
  // reads as free-floating text on the photo instead of a scrolling field.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft.content, draft.fontSize, activeFont.css, fontWeight, draft.boxOn, composeWidth]);

  // Suppresses iOS Safari's auto-zoom-on-input-focus for this screen only —
  // restores the original viewport meta on close so the rest of the app keeps
  // normal pinch-zoom behavior.
  useEffect(() => {
    const meta = document.querySelector('meta[name="viewport"]');
    if (!meta) return;
    const original = meta.getAttribute("content");
    const ours =
      "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, interactive-widget=overlays-content";
    meta.setAttribute("content", ours);
    return () => {
      // Only while it's still ours. If the whole page is unmounting with the
      // panel open, useLockedViewport has already put the app's own value back
      // by now, and writing this snapshot over it would leave this screen's
      // keyboard contract on whatever page comes next.
      if (original !== null && meta.getAttribute("content") === ours) {
        meta.setAttribute("content", original);
      }
    };
  }, []);

  // ---- two-finger pinch: size + rotation ----
  // The Size slider is there for one-handed use; pinch is the direct-manipulation
  // path people reach for first, and it drives the same draft.
  const pinchPointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStart = useRef<{
    distance: number;
    angle: number;
    fontSize: number;
    rotation: number;
  } | null>(null);
  // Set while a pinch is in flight so the compose background's tap-to-place
  // doesn't fire when the fingers lift.
  const pinchedRef = useRef(false);

  const pinchInfo = (pts: { x: number; y: number }[]) => {
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return { distance: Math.hypot(dx, dy), angle: (Math.atan2(dy, dx) * 180) / Math.PI };
  };

  const onComposePointerDown = useCallback(
    (e: React.PointerEvent) => {
      pinchPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pts = [...pinchPointers.current.values()];
      if (pts.length === 2) {
        const g = pinchInfo(pts);
        pinchStart.current = {
          distance: g.distance,
          angle: g.angle,
          fontSize: draft.fontSize,
          rotation: draft.rotation,
        };
        pinchedRef.current = true;
      }
    },
    [draft.fontSize, draft.rotation],
  );

  const onComposePointerMove = useCallback((e: React.PointerEvent) => {
    if (!pinchPointers.current.has(e.pointerId)) return;
    pinchPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const start = pinchStart.current;
    if (!start) return;
    const pts = [...pinchPointers.current.values()];
    if (pts.length < 2) return;
    const g = pinchInfo(pts);
    const factor = start.distance > 0 ? g.distance / start.distance : 1;
    setDraft((d) => ({
      ...d,
      fontSize: Math.round(
        Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, start.fontSize * factor)),
      ),
      rotation: start.rotation + (g.angle - start.angle),
    }));
  }, []);

  const onComposePointerUp = useCallback((e: React.PointerEvent) => {
    pinchPointers.current.delete(e.pointerId);
    if (pinchPointers.current.size < 2) pinchStart.current = null;
    if (pinchPointers.current.size === 0) {
      // Clear on the next tick so the click that follows the final pointerup is
      // still suppressed by the guard.
      setTimeout(() => {
        pinchedRef.current = false;
      }, 0);
    }
  }, []);

  // Single commit path for every way of saying "done": the Done button, a tap
  // on the picture outside the caption, the back gesture, Cmd/Ctrl+Enter.
  // Guarded so it only actually runs once even if two fire back to back.
  const commit = useCallback(() => {
    if (committedRef.current) return;
    // Refuse rather than strip. The panel stays open with the reason on
    // screen; clearing the text, or Cancel, is always a way out.
    if (blocked.length > 0) return;
    committedRef.current = true;

    const trimmed = draft.content.trim();
    const width = containerRef.current?.clientWidth || boxWidth;
    const font = fontOf(draft.fontId).css;
    const weight = WEIGHT_LEVELS[draft.weightLevel];

    if (editing) {
      if (trimmed.length === 0) {
        removeLayer(editing.id);
      } else {
        updateLayer(editing.id, {
          content: trimmed,
          font,
          color: draft.color,
          fontSize: draft.fontSize / width,
          align: draft.align,
          boxColor: draft.boxOn ? BOX_COLOR : null,
          fontWeight: weight,
          rotation: draft.rotation,
        } as Partial<TextLayer>);
      }
    } else if (trimmed.length > 0) {
      const layer: TextLayer = {
        id: `text-${Date.now()}`,
        kind: "text",
        x: 0.5,
        y: 0.5,
        scale: 1,
        rotation: draft.rotation,
        zIndex: 0,
        content: trimmed,
        font,
        color: draft.color,
        fontSize: draft.fontSize / width,
        align: draft.align,
        boxColor: draft.boxOn ? BOX_COLOR : null,
        fontWeight: weight,
      };
      addLayer(layer);
    }
    // trimmed === "" and not editing: nothing typed, nothing to do — just closes.

    onClose();
  }, [
    draft,
    editing,
    containerRef,
    boxWidth,
    addLayer,
    updateLayer,
    removeLayer,
    onClose,
    blocked,
  ]);

  // Backs out leaving the caption exactly as it was.
  const cancel = useCallback(() => {
    committedRef.current = true;
    onClose();
  }, [onClose]);

  const deleteCaption = useCallback(() => {
    if (!editing) return;
    committedRef.current = true;
    removeLayer(editing.id);
    onClose();
  }, [editing, removeLayer, onClose]);

  // The back gesture places the caption, like Done. A stray swipe must never be
  // the thing that throws away what was typed — and back can't be refused, so
  // text that isn't allowed on a post backs out instead.
  useOverlayHistory(true, () => (blocked.length > 0 ? cancel() : commit()));

  // Something Cancel would throw away: typed text for a new caption, any change
  // at all for one that already exists.
  const hasWork = editing ? !sameDraft(draft, initial) : draft.content.trim().length > 0;

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        // Plain Enter is a newline; Cmd/Ctrl+Enter keeps a commit shortcut for
        // anyone editing on a desktop.
        e.preventDefault();
        commit();
      }
    },
    [cancel, commit],
  );

  const showTab = (next: Tab) => {
    setTab(next);
    const el = inputRef.current;
    if (!el) return;
    if (next === "type") {
      // Android's back key hides the keyboard without blurring the field, and
      // focus() on a field that already has focus is a no-op — so with the
      // keyboard down, drop focus first or the keyboard never comes back.
      if (!keyboardUp && document.activeElement === el) el.blur();
      el.focus({ preventScroll: true });
    } else {
      // The style panels take the keyboard's place rather than stacking on it.
      el.blur();
    }
  };

  const rotated = Math.abs(normalizeAngle(draft.rotation)) >= 0.5;

  return (
    <div
      className="oak-motion-fade absolute left-0 right-0 z-40 flex flex-col"
      style={{
        top: viewport.top,
        height: viewport.height || "100%",
        fontFamily: "'SF Pro', system-ui, sans-serif",
      }}
    >
      {/* The two ways out that lose something, up top and apart, away from
          Done. onMouseDown preventDefault keeps a tap here from blurring the
          caption (and dropping the keyboard) before the button even acts. */}
      <div
        onMouseDown={(e) => e.preventDefault()}
        className="flex shrink-0 items-center justify-between gap-3 px-3 pb-2 pt-[calc(env(safe-area-inset-top)+10px)]"
      >
        <CancelButton hasWork={hasWork} onCancel={cancel} />
        {editing && <DeleteCaptionButton onConfirm={deleteCaption} />}
      </div>

      {/* Tapping this background area (anywhere that isn't the caption) places
          the text and returns to the editor. Layers already on the photo stay
          visible behind it — the page keeps its own LayerOverlay mounted while
          this panel is open, so drawings and other captions don't blink out
          while you type. */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center"
        style={{ touchAction: "none" }}
        onPointerDown={onComposePointerDown}
        onPointerMove={onComposePointerMove}
        onPointerUp={onComposePointerUp}
        onPointerCancel={onComposePointerUp}
        onClick={() => {
          // A pinch ends with a pointerup that the browser follows with a click;
          // committing there would close the panel the instant you finish
          // resizing.
          if (pinchedRef.current) return;
          commit();
        }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={draft.content}
          aria-label="Your text"
          onChange={(e) => patch({ content: e.target.value })}
          onKeyDown={handleKeyDown}
          // Tapping the caption while a style panel is up goes back to typing.
          onFocus={() => setTab("type")}
          onClick={(e) => e.stopPropagation()}
          placeholder="Type your text"
          className="placeholder:text-current placeholder:opacity-60"
          style={{
            fontFamily: activeFont.css,
            color: draft.color,
            fontSize: draft.fontSize,
            fontWeight,
            textAlign: draft.align,
            lineHeight: TEXT_LAYER_LINE_HEIGHT,
            background: draft.boxOn ? BOX_COLOR : "transparent",
            // Same font-size multiples the placed layer and the bake use, so the
            // box you compose in is the box that ends up in the file.
            padding: draft.boxOn
              ? `${draft.fontSize * TEXT_LAYER_BOX_PAD_Y}px ${draft.fontSize * TEXT_LAYER_BOX_PAD_X}px`
              : 0,
            borderRadius: draft.boxOn ? draft.fontSize * TEXT_LAYER_BOX_RADIUS : 0,
            border: "none",
            outline: "none",
            width: composeWidth,
            maxHeight: "100%",
            resize: "none",
            overflow: "hidden",
            overflowWrap: "break-word",
            // Live preview of the pinched angle. The textarea still edits
            // normally while rotated — the caret and selection follow the
            // transform.
            transform: draft.rotation ? `rotate(${draft.rotation}deg)` : undefined,
            textShadow: draft.boxOn
              ? "none"
              : `0 ${draft.fontSize * TEXT_LAYER_SHADOW_OFFSET_Y}px ${draft.fontSize * TEXT_LAYER_SHADOW_BLUR}px ${TEXT_LAYER_SHADOW_COLOR}`,
          }}
        />
      </div>

      {/* A solid sheet rather than glass: it's where the eye goes to choose,
          and it sits on the keyboard like the keyboard's own top row. */}
      <div
        className="shrink-0 rounded-t-[22px] border-t border-white/10"
        style={{
          background: SHEET_BG,
          paddingBottom: keyboardUp ? 8 : "calc(env(safe-area-inset-bottom) + 12px)",
        }}
      >
        {/* Why the text won't go on — right above the Done it disables, and in
            the sheet's own type size rather than a footnote. */}
        {blocked.length > 0 && (
          <p
            role="alert"
            className="oak-motion-fade px-5 pt-3.5 text-[15px] leading-snug text-amber-300"
          >
            {blockedContentMessage(blocked)}
          </p>
        )}

        <div
          onMouseDown={(e) => e.preventDefault()}
          className="flex items-center gap-2 px-3 pb-2 pt-3"
        >
          <div
            role="tablist"
            aria-label="Text options"
            className="flex min-w-0 flex-1 rounded-full bg-white/[0.08] p-1"
          >
            <TabButton id="type" current={tab} onSelect={showTab} label="Type">
              <Keyboard size={17} className="shrink-0" />
              <span>Type</span>
            </TabButton>
            <TabButton id="font" current={tab} onSelect={showTab} label="Font">
              {/* Written in the font in use, so the tab says which one it is. */}
              <span className="truncate" style={{ fontFamily: activeFont.css }}>
                Font
              </span>
            </TabButton>
            <TabButton id="colour" current={tab} onSelect={showTab} label="Colour">
              {/* The text-colour idiom: the word, underlined in the colour. */}
              <span className="relative pb-0.5">
                Colour
                <span
                  aria-hidden
                  className="absolute inset-x-0 -bottom-[3px] h-[4px] rounded-full"
                  style={{
                    background: draft.color,
                    boxShadow:
                      tab === "colour"
                        ? "0 0 0 1px rgba(0,0,0,0.22)"
                        : "0 0 0 1px rgba(255,255,255,0.3)",
                  }}
                />
              </span>
            </TabButton>
            <TabButton id="style" current={tab} onSelect={showTab} label="Style">
              <span>Style</span>
            </TabButton>
          </div>
          <button
            type="button"
            onClick={commit}
            disabled={blocked.length > 0}
            className="oak-motion-control flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-white pl-3 pr-4 text-[15px] font-semibold text-black active:scale-95 disabled:opacity-30"
          >
            <Check size={17} strokeWidth={2.5} /> Done
          </button>
        </div>

        {tab !== "type" && (
          <div key={tab} role="tabpanel" className="oak-motion-enter px-4 pb-1 pt-2">
            {tab === "font" && (
              <div role="group" aria-label="Fonts" className="grid grid-cols-4 gap-2">
                {FONTS.map((font) => {
                  const active = font.id === draft.fontId;
                  return (
                    <button
                      key={font.id}
                      type="button"
                      onClick={() => patch({ fontId: font.id })}
                      aria-pressed={active}
                      className="oak-motion-control flex h-12 min-w-0 items-center justify-center rounded-2xl px-1.5 text-[17px] active:scale-95"
                      style={{
                        fontFamily: font.css,
                        fontWeight,
                        background: active ? "#fff" : "rgba(255,255,255,0.08)",
                        color: active ? "#000" : "#fff",
                      }}
                    >
                      <span className="truncate leading-[1.5]">{font.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {tab === "colour" && (
              <>
                <div
                  role="group"
                  aria-label="Text colour"
                  className="grid grid-cols-5 justify-items-center gap-y-1"
                >
                  {COLORS.map((color) => {
                    const active = color === draft.color.toLowerCase();
                    return (
                      // A 56px target around a 44px swatch, so neighbours
                      // don't share a thumb.
                      <button
                        key={color}
                        type="button"
                        onClick={() => patch({ color })}
                        aria-label={COLOR_NAMES[color] ?? color}
                        aria-pressed={active}
                        className="oak-motion-control flex h-14 w-14 items-center justify-center rounded-full active:scale-90"
                      >
                        <span
                          className="flex h-11 w-11 items-center justify-center rounded-full"
                          style={{
                            background: color,
                            boxShadow: active
                              ? `0 0 0 3px ${SHEET_BG}, 0 0 0 5.5px #fff`
                              : "inset 0 0 0 1px rgba(255,255,255,0.28)",
                          }}
                        >
                          {active && (
                            <Check
                              size={20}
                              strokeWidth={3}
                              color={isLightColor(color) ? "#000" : "#fff"}
                            />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div role="group" aria-label="Background" className="mt-2 grid grid-cols-2 gap-2">
                  {[false, true].map((on) => {
                    const active = draft.boxOn === on;
                    return (
                      <button
                        key={String(on)}
                        type="button"
                        onClick={() => patch({ boxOn: on })}
                        aria-pressed={active}
                        className="oak-motion-control flex h-14 min-w-0 items-center gap-3 rounded-2xl pl-1.5 pr-3 text-[15px] font-semibold active:scale-95"
                        style={{
                          background: active ? "#fff" : "rgba(255,255,255,0.08)",
                          color: active ? "#000" : "#fff",
                        }}
                      >
                        {/* What the caption will look like each way, in its
                            own font and colour. */}
                        <span
                          aria-hidden
                          className="flex h-11 w-14 shrink-0 items-center justify-center rounded-xl"
                          style={{ background: PREVIEW_STAGE }}
                        >
                          <span
                            style={{
                              fontFamily: activeFont.css,
                              fontWeight,
                              color: draft.color,
                              fontSize: 17,
                              lineHeight: 1.2,
                              background: on ? BOX_COLOR : "transparent",
                              padding: on ? "1px 6px" : 0,
                              borderRadius: on ? 6 : 0,
                              textShadow: on ? "none" : `0 1px 3px ${TEXT_LAYER_SHADOW_COLOR}`,
                            }}
                          >
                            Aa
                          </span>
                        </span>
                        <span className="truncate">{on ? "Box" : "Plain"}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {tab === "style" && (
              <>
                <StudioSlider
                  label="Size"
                  value={draft.fontSize}
                  min={MIN_FONT_SIZE}
                  max={MAX_FONT_SIZE}
                  resetTo={DEFAULT_FONT_SIZE}
                  onChange={(fontSize) => patch({ fontSize })}
                />
                <div role="group" aria-label="Alignment" className="mt-1 grid grid-cols-3 gap-2">
                  {ALIGNS.map(({ id, label, icon: Icon }) => {
                    const active = draft.align === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => patch({ align: id })}
                        aria-pressed={active}
                        className="oak-motion-control flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-full px-2 text-[15px] font-semibold active:scale-95"
                        style={{
                          background: active ? "#fff" : "rgba(255,255,255,0.08)",
                          color: active ? "#000" : "#fff",
                        }}
                      >
                        <Icon size={18} className="shrink-0" />
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2.5 flex items-center gap-2">
                  <span className="w-[60px] shrink-0 text-[15px] font-medium text-white/90">
                    Weight
                  </span>
                  <div role="group" aria-label="Weight" className="grid flex-1 grid-cols-5 gap-1.5">
                    {WEIGHT_LEVELS.map((weight, i) => {
                      const active = draft.weightLevel === i;
                      return (
                        // Each one is the caption's own font at that weight:
                        // the button IS the preview.
                        <button
                          key={weight}
                          type="button"
                          onClick={() => patch({ weightLevel: i })}
                          aria-label={WEIGHT_NAMES[i]}
                          aria-pressed={active}
                          className="oak-motion-control flex h-11 min-w-0 items-center justify-center rounded-full text-[17px] active:scale-95"
                          style={{
                            fontFamily: activeFont.css,
                            fontWeight: weight,
                            background: active ? "#fff" : "rgba(255,255,255,0.08)",
                            color: active ? "#000" : "#fff",
                          }}
                        >
                          Aa
                        </button>
                      );
                    })}
                  </div>
                </div>
                {/* A two-finger resize nearly always tilts the caption a few
                    degrees by accident; this undoes just that. */}
                {rotated && (
                  <button
                    type="button"
                    onClick={() => patch({ rotation: 0 })}
                    className="oak-motion-control oak-motion-enter mt-2.5 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-white/[0.08] px-4 text-[15px] font-semibold text-white active:scale-[0.98]"
                  >
                    <RotateCcw size={17} />
                    Straighten
                    <span className="tabular-nums text-white/70">
                      {Math.round(normalizeAngle(draft.rotation))}°
                    </span>
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function TabButton({
  id,
  current,
  onSelect,
  label,
  children,
}: {
  id: Tab;
  current: Tab;
  onSelect: (id: Tab) => void;
  label: string;
  children: React.ReactNode;
}) {
  const active = id === current;
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      aria-label={label}
      onClick={() => onSelect(id)}
      className="oak-motion-control flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-1 text-[15px] font-semibold"
      style={{
        background: active ? "#fff" : "transparent",
        color: active ? "#000" : "rgba(255,255,255,0.9)",
      }}
    >
      {children}
    </button>
  );
}

/** Floating over the picture, so glass rather than a sheet. Leaves at once when
 *  there's nothing to lose; otherwise the first tap only asks. */
function CancelButton({ hasWork, onCancel }: { hasWork: boolean; onCancel: () => void }) {
  const [armed, setArmed] = useArmed();
  return (
    <button
      type="button"
      onClick={() => {
        if (hasWork && !armed) return setArmed(true);
        setArmed(false);
        onCancel();
      }}
      aria-label={armed ? "Tap again to discard" : "Cancel"}
      className={`oak-motion-control relative flex h-11 items-center gap-1.5 rounded-full pl-3 pr-4 text-[15px] font-semibold text-white active:scale-95 ${GLASS_RIM}`}
      style={{ ...glassClear, ...(armed ? { background: DANGER } : null) }}
    >
      <X size={18} strokeWidth={2.25} />
      <span>{armed ? "Discard?" : "Cancel"}</span>
    </button>
  );
}

function DeleteCaptionButton({ onConfirm }: { onConfirm: () => void }) {
  const [armed, setArmed] = useArmed();
  return (
    <button
      type="button"
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
      aria-label={armed ? "Tap again to delete" : "Delete this text"}
      className={`oak-motion-control relative flex h-11 items-center gap-1.5 rounded-full pl-3 pr-4 text-[15px] font-semibold active:scale-95 ${GLASS_RIM}`}
      style={{
        ...glassClear,
        ...(armed ? { background: DANGER } : null),
        color: armed ? "#fff" : "#FF8A8A",
      }}
    >
      <Trash2 size={18} />
      <span>{armed ? "Delete?" : "Delete"}</span>
    </button>
  );
}

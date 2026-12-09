import { useContext, type CSSProperties, type ReactNode } from "react";
import { useArmed } from "./use-armed";
import { PanelCancelContext } from "./panel-cancel";
import { Check, RotateCcw, Trash2, X } from "lucide-react";

// Shared chrome for the studio's bottom region.
//
// A studio panel is NOT a modal. CameraPanel dims the whole screen because the
// camera has nothing to look at while you pick a flash mode; here the picture and
// the timeline ARE the feedback for every control, so a panel replaces the
// toolbar in place and leaves everything above it live and scrubable.
//
// The rules every panel here follows, because sellers use this one-handed on a
// phone held at arm's length (Diadem, 2026-12-08: "design that doesn't force
// them to squint or be careful with their fingers"):
//   - nothing tappable under 44px, and neighbours spaced so a thumb can't
//     land on two at once;
//   - labels 14-17px, white, not grey body copy; say what a thing does in two
//     words on the control instead of a sentence under it;
//   - Done is a word, not a tick; Reset is a word too, and separate from it;
//   - X (top left) closes without keeping anything changed since the panel
//     opened (Diadem, 2026-12-09); Done keeps it;
//   - Delete takes two taps (DeleteButton), and stays away from the buttons
//     people press most.

export function StudioSheet({
  title,
  onDone,
  onReset,
  resetDisabled = false,
  children,
  footer,
  doneDisabled = false,
  onDelete,
  deleteLabel = "Delete",
  headerAction,
}: {
  title: string;
  onDone: () => void;
  /** A small toggle that belongs to the whole panel (Canvas's guides), up in
   *  the header so it doesn't cost the preview a row. */
  headerAction?: ReactNode;
  /** For a panel about one thing on the timeline (a caption, a sticker, a
   *  track): Delete lives up here, apart from the buttons used most, and
   *  takes two taps. */
  onDelete?: () => void;
  /** Screen-reader name for it, e.g. "Delete caption". */
  deleteLabel?: string;
  onReset?: () => void;
  /** Already at the starting point: Reset stays put but can't be pressed. */
  resetDisabled?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  /** Holds the sheet open when what's in it isn't allowed out yet — the text
   *  tool uses it for content that can't go on a post. */
  doneDisabled?: boolean;
}) {
  const cancel = useContext(PanelCancelContext);
  return (
    // A layer over the editor, not part of it: the editor is pure black, so a
    // near-black sheet read as more of the same. A lighter surface, a lit top
    // edge and a shadow cast up onto the timeline set it apart, and nothing
    // inside the panel changes.
    <div
      className="relative rounded-t-[22px]"
      style={{
        background: "#1A1A1D",
        boxShadow:
          "inset 0 1px 0 rgba(255,255,255,0.16), 0 -10px 28px rgba(0,0,0,0.75), 0 -1px 0 rgba(0,0,0,0.9)",
      }}
    >
      <div className={`flex h-14 items-center gap-2 pr-3 ${cancel ? "pl-2" : "pl-5"}`}>
        {cancel && (
          <button
            type="button"
            onClick={cancel}
            aria-label="Close without saving"
            className="oak-motion-control flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/85 active:scale-95"
          >
            <X size={20} strokeWidth={2.25} />
          </button>
        )}
        <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold">{title}</h2>
        {onDelete && <HeaderDelete label={deleteLabel} onConfirm={onDelete} />}
        {headerAction}
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            disabled={resetDisabled}
            className="oak-motion-control flex h-11 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium text-white/85 active:scale-95 disabled:opacity-30"
          >
            <RotateCcw size={16} /> Reset
          </button>
        )}
        <button
          type="button"
          onClick={onDone}
          disabled={doneDisabled}
          className="oak-motion-control flex h-11 items-center gap-1.5 rounded-full bg-white pl-3.5 pr-4 text-[15px] font-semibold text-black active:scale-95 disabled:opacity-30"
        >
          <Check size={17} strokeWidth={2.5} /> Done
        </button>
      </div>
      <div className="px-4 pb-2">{children}</div>
      {footer}
    </div>
  );
}

function HeaderDelete({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const [armed, setArmed] = useArmed();
  return (
    <button
      type="button"
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
      aria-label={armed ? "Tap again to delete" : label}
      className="oak-motion-control mr-1 flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3 text-[15px] font-semibold active:scale-95"
      style={{
        background: armed ? "#E5484D" : "rgba(255,255,255,0.10)",
        color: armed ? "#fff" : "#FF7A7A",
      }}
    >
      <Trash2 size={18} />
      {armed && <span>Delete?</span>}
    </button>
  );
}

export function StudioSlider({
  label,
  value,
  min,
  max,
  step = 1,
  suffix,
  format,
  origin,
  resetTo,
  onChange,
  onCommitStart,
  onCommitEnd,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  /** The readout, when "1.25" plus a suffix isn't how people say it. */
  format?: (value: number) => string;
  /** Where the lit part of the track starts — 0 on a -100…100 slider, so
   *  +20 lights from the middle. Defaults to the left end. */
  origin?: number;
  /** Shows a reset button next to the readout whenever the value is off it. */
  resetTo?: number;
  onChange: (value: number) => void;
  onCommitStart?: () => void;
  onCommitEnd?: () => void;
}) {
  const pct = (v: number) => ((Math.min(max, Math.max(min, v)) - min) / (max - min || 1)) * 100;
  const base = origin ?? min;
  const range = {
    "--from": `${pct(Math.min(base, value))}%`,
    "--to": `${pct(Math.max(base, value))}%`,
  } as CSSProperties;
  const shown = format
    ? format(value)
    : `${Number.isInteger(value) ? value : value.toFixed(2)}${suffix ?? ""}`;
  const offReset = resetTo !== undefined && Math.abs(value - resetTo) > 1e-6;

  return (
    <div className="py-0.5">
      <div className="flex h-8 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-white/90">
          {label}
        </span>
        <span className="text-[15px] font-semibold tabular-nums">{shown}</span>
        {resetTo !== undefined && (
          <button
            type="button"
            onClick={() => onChange(resetTo)}
            aria-label={`Reset ${label.toLowerCase()}`}
            // Hidden, not removed, at its resting value, so the readout
            // doesn't jump sideways the moment the slider moves.
            className={`oak-hit oak-motion-control flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.12] active:scale-90 ${offReset ? "" : "invisible"}`}
          >
            <RotateCcw size={14} />
          </button>
        )}
      </div>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        // A drag is one undo step, not one per pixel — see beginHistoryGroup.
        onPointerDown={onCommitStart}
        onPointerUp={onCommitEnd}
        onPointerCancel={onCommitEnd}
        onChange={(e) => onChange(Number(e.target.value))}
        className="oak-studio-range"
        style={range}
      />
    </div>
  );
}

/** A choice in a row of choices, or a toggle. */
export function Pill({
  active,
  onClick,
  children,
  disabled,
  tone = "neutral",
}: {
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
  tone?: "neutral" | "danger";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className="oak-motion-control flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-[15px] font-semibold active:scale-95 disabled:opacity-35"
      style={{
        background: active ? "#fff" : "rgba(255,255,255,0.10)",
        color: active ? "#000" : tone === "danger" ? "#FF7A7A" : "#fff",
      }}
    >
      {children}
    </button>
  );
}

/** A sideways-scrolling row of pills that runs to the screen's edges rather
 *  than being clipped at the panel's padding, so it's obvious there's more. */
export function ChipRow({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`-mx-4 flex gap-2 overflow-x-auto px-4 pb-3 [&::-webkit-scrollbar]:hidden ${className}`}
    >
      {children}
    </div>
  );
}

/** A big square choice with a picture — for a handful of options where the
 *  picture says more than the word. */
export function OptionTile({
  label,
  icon,
  active,
  onClick,
  disabled,
}: {
  label: string;
  icon: ReactNode;
  active?: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className="oak-motion-control flex h-[76px] min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-2xl px-1 active:scale-95 disabled:opacity-35"
      style={{
        background: active ? "#fff" : "rgba(255,255,255,0.08)",
        color: active ? "#000" : "#fff",
      }}
    >
      {icon}
      <span className="max-w-full truncate text-[14px] font-semibold leading-tight">{label}</span>
    </button>
  );
}

/** The panel's main action, full width. */
export function ActionButton({
  children,
  icon,
  onClick,
  disabled,
  tone = "primary",
}: {
  children: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: "primary" | "secondary" | "done";
}) {
  const look =
    tone === "primary"
      ? "bg-white text-black disabled:opacity-50"
      : tone === "secondary"
        ? "bg-white/[0.12] text-white disabled:opacity-40"
        : "bg-white/[0.08] text-white/85";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`oak-motion-control flex h-12 w-full min-w-0 items-center justify-center gap-2 rounded-full px-4 text-[16px] font-semibold active:scale-[0.98] ${look}`}
    >
      {icon}
      <span className="truncate">{children}</span>
    </button>
  );
}

export function DeleteButton({
  label = "Delete",
  onConfirm,
  wide = false,
}: {
  label?: string;
  onConfirm: () => void;
  /** Full width rather than sized to its words. */
  wide?: boolean;
}) {
  const [armed, setArmed] = useArmed();
  return (
    <button
      type="button"
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
      aria-live="polite"
      className={`oak-motion-control flex h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-[15px] font-semibold active:scale-95 ${wide ? "w-full" : ""}`}
      style={{
        background: armed ? "#E5484D" : "rgba(255,255,255,0.10)",
        color: armed ? "#fff" : "#FF7A7A",
      }}
    >
      <Trash2 size={17} />
      {armed ? "Tap again to delete" : label}
    </button>
  );
}

/** A segmented switch between the parts of a busy panel, so it shows one
 *  part at a time instead of stacking all of them taller than the preview. */
export function PanelTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="tablist" className="mb-3 flex rounded-full bg-white/[0.08] p-1">
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className="oak-motion-control h-10 flex-1 rounded-full text-[15px] font-semibold"
            style={{
              background: active ? "#fff" : "transparent",
              color: active ? "#000" : "rgba(255,255,255,0.85)",
            }}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <p className="pb-2 pt-1 text-[14px] font-semibold text-white/65">{children}</p>;
}

export function ToolButton({
  label,
  icon,
  onClick,
  disabled,
  tone = "neutral",
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: "neutral" | "danger";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="oak-motion-control flex h-[68px] min-w-[78px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl px-3 active:scale-95 disabled:opacity-30"
      style={{
        background: "rgba(255,255,255,0.08)",
        color: tone === "danger" ? "#FF7A7A" : "#fff",
      }}
    >
      {icon}
      <span className="whitespace-nowrap text-[13px] font-medium leading-none">{label}</span>
    </button>
  );
}

/** Said when a panel has nothing to work on yet. Readable, not a footnote. */
export function EmptyHint({ children }: { children: ReactNode }) {
  return <p className="py-4 text-center text-[15px] leading-snug text-white/80">{children}</p>;
}

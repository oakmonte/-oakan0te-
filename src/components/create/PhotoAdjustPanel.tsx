import { useEffect, useRef, useState } from "react";
import {
  Aperture,
  Contrast,
  Droplet,
  Moon,
  Sun,
  SunDim,
  Thermometer,
  type LucideIcon,
} from "lucide-react";
import {
  ADJUST_CONTROLS,
  NEUTRAL_ADJUST,
  isNeutralAdjust,
  type PhotoAdjust,
} from "@/lib/photo-adjust";
import { StudioSheet, StudioSlider } from "@/components/studio/controls";
import { useOverlayHistory } from "@/hooks/use-overlay-history";

const ICONS: Record<keyof PhotoAdjust, LucideIcon> = {
  exposure: Sun,
  contrast: Contrast,
  highlights: SunDim,
  shadows: Moon,
  temperature: Thermometer,
  vibrance: Droplet,
  vignette: Aperture,
};

const signed = (v: number) => (v > 0 ? `+${v}` : String(v));

/** The Adjust tool. A bottom sheet rather than an overlay because there's
 *  nothing on the frame to place or drag — you change a number and watch the
 *  photo behind it, so the sheet stays as short as it can and the media keeps
 *  as much of the screen as possible.
 *
 *  One setting at a time, the same shape as the video editor's Adjust (see
 *  studio/panels/GradePanels.tsx): a row of tiles, each showing its value once
 *  it's been moved, over one full-size slider for the tile picked. Seven
 *  sliders stacked took most of the screen, and the photo being adjusted
 *  shrank to a stamp above them.
 *
 *  Every slider but Vignette is bipolar and lit from 0, so "back to untouched"
 *  is a place you can see; each has its own reset once it's moved, and the
 *  header's Reset puts all of them back. */
export default function PhotoAdjustPanel({
  open,
  value,
  onChange,
  onClose,
  onHeightChange,
}: {
  open: boolean;
  value: PhotoAdjust;
  onChange: (next: PhotoAdjust) => void;
  onClose: () => void;
  /** Reports the sheet's actual rendered height so the caller can reserve
   *  exactly that much space above it instead of guessing — this panel is
   *  deliberately content-sized (see doc above), not a fixed height, so a
   *  static reservation drifts out of sync whenever a control is added or
   *  removed. */
  onHeightChange?: (height: number) => void;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [key, setKey] = useState<keyof PhotoAdjust>("exposure");

  // The back gesture closes the sheet instead of leaving the editor.
  useOverlayHistory(open, onClose);

  useEffect(() => {
    if (!open || !onHeightChange) return;
    const el = sheetRef.current;
    if (!el) return;
    const report = () => onHeightChange(el.getBoundingClientRect().height);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, onHeightChange]);

  if (!open) return null;

  const control = ADJUST_CONTROLS.find((c) => c.key === key) ?? ADJUST_CONTROLS[0];
  const min = control.min ?? -100;

  return (
    <div className="absolute inset-x-0 bottom-0 z-40">
      <div className="absolute inset-0 -top-[100vh]" onClick={onClose} />
      <div ref={sheetRef} className="oak-motion-enter relative">
        <StudioSheet
          title="Adjust"
          onDone={onClose}
          onReset={() => onChange(NEUTRAL_ADJUST)}
          resetDisabled={isNeutralAdjust(value)}
          footer={<div aria-hidden style={{ height: "max(env(safe-area-inset-bottom), 12px)" }} />}
        >
          <div
            className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-3 [&::-webkit-scrollbar]:hidden"
            style={{ scrollbarWidth: "none" }}
          >
            {ADJUST_CONTROLS.map((c) => {
              const Icon = ICONS[c.key];
              const active = c.key === key;
              const moved = value[c.key] !== NEUTRAL_ADJUST[c.key];
              return (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={active}
                  aria-label={moved ? `${c.label}, ${signed(value[c.key])}` : c.label}
                  onClick={() => setKey(c.key)}
                  className="oak-motion-control flex h-[68px] w-[84px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl active:scale-95"
                  style={{
                    background: active ? "#fff" : "rgba(255,255,255,0.08)",
                    color: active ? "#000" : "#fff",
                  }}
                >
                  <Icon size={21} />
                  <span className="text-[14px] font-semibold leading-none tabular-nums">
                    {moved ? signed(value[c.key]) : c.label}
                  </span>
                </button>
              );
            })}
          </div>
          <StudioSlider
            label={control.label}
            value={value[control.key]}
            min={min}
            max={100}
            origin={NEUTRAL_ADJUST[control.key]}
            resetTo={NEUTRAL_ADJUST[control.key]}
            format={min < 0 ? signed : undefined}
            onChange={(v) => onChange({ ...value, [control.key]: v })}
          />
        </StudioSheet>
      </div>
    </div>
  );
}

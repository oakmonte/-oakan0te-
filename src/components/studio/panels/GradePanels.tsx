import { useState } from "react";
import { Aperture, CloudFog, Contrast, Copy, Droplet, Sun, Thermometer } from "lucide-react";
import {
  CAMERA_FILTERS,
  FILTER_CATEGORIES,
  type CameraFilter,
} from "@/components/camera/filter-data";
import { ADJUSTMENT_CONTROLS, resetAdjustments } from "@/lib/studio/adjustments";
import { useFilterThumbnail } from "@/lib/filter-thumbnail";
import { ActionButton, ChipRow, EmptyHint, Pill, StudioSheet, StudioSlider } from "../controls";
import { NEUTRAL_ADJUSTMENTS, type Adjustments, type VideoClip } from "@/lib/studio/types";

function FilterSwatch({ filter, active }: { filter: CameraFilter; active: boolean }) {
  const thumb = useFilterThumbnail(filter);
  return (
    <span
      className="block h-16 w-16 rounded-xl bg-cover bg-center"
      style={{
        backgroundColor: filter.thumbnailColor,
        backgroundImage: thumb ? `url(${thumb})` : undefined,
        boxShadow: active ? "0 0 0 2.5px #fff" : "inset 0 0 0 1px rgba(255,255,255,0.15)",
      }}
    />
  );
}

type Group = { begin: () => void; end: () => void };

const categoryLabel = (c: string) => (c === "bw" ? "B&W" : c[0].toUpperCase() + c.slice(1));

export function FilterPanel({
  clip,
  canApplyAll,
  onPick,
  onPreview,
  onApplyAll,
  onDone,
}: {
  clip: VideoClip | null;
  /** There's more than one clip to apply it to. */
  canApplyAll: boolean;
  onPick: (filterId: string) => void;
  onPreview: (filterId: string | null) => void;
  onApplyAll: (filterId: string) => void;
  onDone: () => void;
}) {
  const [category, setCategory] = useState<string>(
    () => CAMERA_FILTERS.find((f) => f.id === clip?.filterId)?.category ?? "portrait",
  );

  if (!clip) {
    return (
      <StudioSheet title="Filters" onDone={onDone}>
        <EmptyHint>Tap a clip on the timeline first.</EmptyHint>
      </StudioSheet>
    );
  }

  const filters = CAMERA_FILTERS.filter((f) => f.category === category);
  // "natural" (the default) isn't a preset at all — it's no filter.
  const pickedName = CAMERA_FILTERS.find((f) => f.id === clip.filterId)?.name;

  return (
    <StudioSheet
      title={pickedName ? `Filter · ${pickedName}` : "Filters"}
      onDone={() => {
        onPreview(null);
        onDone();
      }}
      onReset={() => onPick("natural")}
      resetDisabled={!pickedName}
    >
      <ChipRow>
        {FILTER_CATEGORIES.filter((c) => c !== "favorites").map((c) => (
          <Pill key={c} active={category === c} onClick={() => setCategory(c)}>
            {categoryLabel(c)}
          </Pill>
        ))}
      </ChipRow>

      <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-3 [&::-webkit-scrollbar]:hidden">
        {filters.map((f) => {
          const active = clip.filterId === f.id;
          return (
            <button
              key={f.id}
              type="button"
              aria-pressed={active}
              // Press-and-hold auditions on the preview, release commits. It
              // used to be pointerenter/leave, a hover contract: on a
              // touchscreen enter fires on tap-down and leave on lift, so the
              // audition lasted exactly as long as the tap.
              onPointerDown={() => onPreview(f.id)}
              onPointerUp={() => onPreview(null)}
              onPointerCancel={() => onPreview(null)}
              onPointerLeave={() => onPreview(null)}
              onClick={() => {
                onPick(f.id);
                onPreview(null);
              }}
              className="oak-motion-control flex w-16 shrink-0 flex-col items-center gap-1.5 active:scale-95"
            >
              <FilterSwatch filter={f} active={active} />
              <span
                className={`w-full truncate text-center text-[13px] ${active ? "font-semibold text-white" : "text-white/85"}`}
              >
                {f.name}
              </span>
            </button>
          );
        })}
      </div>

      {canApplyAll && (
        <div className="pb-1">
          <ActionButton
            tone="secondary"
            icon={<Copy size={18} />}
            onClick={() => onApplyAll(clip.filterId)}
          >
            Use on every clip
          </ActionButton>
        </div>
      )}
    </StudioSheet>
  );
}

const ADJUST_ICONS: Record<keyof Adjustments, typeof Sun> = {
  brightness: Sun,
  contrast: Contrast,
  saturation: Droplet,
  warmth: Thermometer,
  fade: CloudFog,
  vignette: Aperture,
};

const signed = (v: number) => (v > 0 ? `+${v}` : String(v));

// One setting at a time: a row of the six, each showing its value once it's
// been moved, and one full-width slider for the one picked. It was six
// sliders in a 168px box that scrolled — reaching Warmth meant scrolling the
// box, and a drag that started a little off a slider scrolled instead.
export function AdjustPanel({
  clip,
  canApplyAll,
  onChange,
  onApplyAll,
  onDone,
  group,
}: {
  clip: VideoClip | null;
  canApplyAll: boolean;
  onChange: (adjustments: Adjustments) => void;
  onApplyAll: (adjustments: Adjustments) => void;
  onDone: () => void;
  group: Group;
}) {
  const [key, setKey] = useState<keyof Adjustments>("brightness");
  if (!clip) {
    return (
      <StudioSheet title="Adjust" onDone={onDone}>
        <EmptyHint>Tap a clip on the timeline first.</EmptyHint>
      </StudioSheet>
    );
  }
  const a = clip.adjustments;
  const control = ADJUSTMENT_CONTROLS.find((c) => c.key === key) ?? ADJUSTMENT_CONTROLS[0];
  const untouched = ADJUSTMENT_CONTROLS.every((c) => a[c.key] === NEUTRAL_ADJUSTMENTS[c.key]);

  return (
    <StudioSheet
      title="Adjust"
      onDone={onDone}
      onReset={() => onChange(resetAdjustments())}
      resetDisabled={untouched}
    >
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-3 [&::-webkit-scrollbar]:hidden">
        {ADJUSTMENT_CONTROLS.map((c) => {
          const Icon = ADJUST_ICONS[c.key];
          const active = c.key === key;
          const moved = a[c.key] !== NEUTRAL_ADJUSTMENTS[c.key];
          return (
            <button
              key={c.key}
              type="button"
              aria-pressed={active}
              onClick={() => setKey(c.key)}
              className="oak-motion-control relative flex h-[68px] w-[78px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl active:scale-95"
              style={{
                background: active ? "#fff" : "rgba(255,255,255,0.08)",
                color: active ? "#000" : "#fff",
              }}
            >
              <Icon size={21} />
              <span className="text-[13px] font-semibold leading-none">
                {moved ? signed(a[c.key]) : c.label}
              </span>
            </button>
          );
        })}
      </div>
      <StudioSlider
        label={control.label}
        value={a[control.key]}
        min={control.min}
        max={control.max}
        origin={NEUTRAL_ADJUSTMENTS[control.key]}
        resetTo={NEUTRAL_ADJUSTMENTS[control.key]}
        format={control.min < 0 ? signed : undefined}
        onChange={(v) => onChange({ ...a, [control.key]: v })}
        onCommitStart={group.begin}
        onCommitEnd={group.end}
      />
      {canApplyAll && (
        <div className="pb-1 pt-2">
          <ActionButton tone="secondary" icon={<Copy size={18} />} onClick={() => onApplyAll(a)}>
            Use on every clip
          </ActionButton>
        </div>
      )}
    </StudioSheet>
  );
}

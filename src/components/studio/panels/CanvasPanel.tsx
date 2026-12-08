import { Grid2x2 } from "lucide-react";
import { SectionLabel, StudioSheet } from "../controls";
import { ASPECT_PRESETS, type FitMode, type StudioProject } from "@/lib/studio/types";

// The video's shape, and what happens to footage that isn't that shape. The
// guides used to come with a paragraph explaining them; turning them on shows
// what they mean faster than reading did.

export function CanvasPanel({
  project,
  onAspect,
  onFitMode,
  showGuides,
  onToggleGuides,
  onDone,
}: {
  project: StudioProject;
  onAspect: (id: string) => void;
  onFitMode: (mode: FitMode) => void;
  showGuides: boolean;
  onToggleGuides: () => void;
  onDone: () => void;
}) {
  return (
    <StudioSheet
      title="Canvas"
      onDone={onDone}
      // Up in the header rather than a row of its own: every row this panel
      // adds is taken off the preview, which is what the guides are drawn on.
      headerAction={
        <button
          type="button"
          aria-pressed={showGuides}
          onClick={onToggleGuides}
          className="oak-motion-control mr-1 flex h-11 items-center gap-1.5 rounded-full px-3.5 text-[15px] font-semibold active:scale-95"
          style={{
            background: showGuides ? "#fff" : "rgba(255,255,255,0.10)",
            color: showGuides ? "#000" : "#fff",
          }}
        >
          <Grid2x2 size={17} /> Guides
        </button>
      }
    >
      {/* Ratios named by where they actually land in Oakmonte, not by number —
          nobody picks "4:5", they pick "the product card". */}
      <div className="grid grid-cols-4 gap-2 pb-3">
        {ASPECT_PRESETS.map((preset) => {
          const active = project.aspectId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={active}
              onClick={() => onAspect(preset.id)}
              className="oak-motion-control flex h-[80px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-2xl active:scale-95"
              style={{
                background: active ? "#fff" : "rgba(255,255,255,0.08)",
                color: active ? "#000" : "#fff",
              }}
            >
              <span
                className="block"
                style={{
                  width: preset.ratio >= 1 ? 30 : 30 * preset.ratio,
                  height: preset.ratio >= 1 ? 30 / preset.ratio : 30,
                  border: "2px solid currentColor",
                  borderRadius: 4,
                }}
              />
              <span className="text-[14px] font-semibold leading-none">{preset.sublabel}</span>
              <span className="text-[13px] font-medium leading-none opacity-75">
                {preset.label}
              </span>
            </button>
          );
        })}
      </div>

      <SectionLabel>Footage that&rsquo;s a different shape</SectionLabel>
      <div className="mb-2 flex rounded-full bg-white/[0.08] p-1" role="radiogroup">
        {(
          [
            ["fill", "Fill the frame"],
            ["fit", "Show all of it"],
          ] as const
        ).map(([mode, label]) => {
          const active = project.fitMode === mode;
          return (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onFitMode(mode)}
              className="oak-motion-control h-10 flex-1 rounded-full text-[15px] font-semibold"
              style={{
                background: active ? "#fff" : "transparent",
                color: active ? "#000" : "rgba(255,255,255,0.85)",
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
    </StudioSheet>
  );
}

import { Ban, Focus, ZoomIn, ZoomOut } from "lucide-react";
import { EmptyHint, OptionTile, StudioSheet } from "../controls";
import { ZOOM_PRESETS, zoomPresetOf, type ClipZoom } from "@/lib/studio/render";
import type { VideoClip } from "@/lib/studio/types";

// Movement on a still: a slow push in or pull out over the clip (Ken Burns),
// or a fixed close-up that crops in on a video. A photo held for five seconds
// with nothing moving reads as a slideshow; the same photo drifting in reads
// as footage.

const ICONS: Record<string, typeof Ban> = {
  none: Ban,
  in: ZoomIn,
  out: ZoomOut,
  close: Focus,
};

export function ZoomPanel({
  clip,
  onZoom,
  onDone,
}: {
  clip: VideoClip | null;
  onZoom: (zoom: ClipZoom | undefined) => void;
  onDone: () => void;
}) {
  if (!clip) {
    return (
      <StudioSheet title="Zoom" onDone={onDone}>
        <EmptyHint>Tap a clip on the timeline first.</EmptyHint>
      </StudioSheet>
    );
  }
  const current = zoomPresetOf(clip.zoom);
  return (
    <StudioSheet
      title="Zoom"
      onDone={onDone}
      onReset={() => onZoom(undefined)}
      resetDisabled={current === "none"}
    >
      <div className="grid grid-cols-4 gap-2 pb-2">
        {ZOOM_PRESETS.map((preset) => {
          const Icon = ICONS[preset.id] ?? ZoomIn;
          return (
            <OptionTile
              key={preset.id}
              label={preset.label}
              icon={<Icon size={22} />}
              active={current === preset.id}
              onClick={() => onZoom(preset.zoom)}
            />
          );
        })}
      </div>
    </StudioSheet>
  );
}

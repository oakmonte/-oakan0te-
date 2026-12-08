import { useState } from "react";
import { EmptyHint, PanelTabs, StudioSheet } from "../controls";
import { AnimRow } from "./AnimRow";
import { TimingRow } from "./TimingRow";
import type { TimedLayer } from "@/lib/studio/types";

// A sticker or drawing on the timeline. There is nothing to type, so this is
// only when it shows and how it arrives: where it sits on the frame is a drag
// on the preview. Captions have TextPanel, which this would otherwise fall
// into — showing an empty "Add a caption…" box for a picture.

type Tab = "timing" | "motion";

export function OverlayPanel({
  layer,
  currentTime,
  onPatch,
  onDelete,
  canSplit,
  onSplit,
  onDuplicate,
  onDone,
}: {
  layer: TimedLayer | null;
  currentTime: number;
  onPatch: (patch: Partial<TimedLayer>) => void;
  onDelete: () => void;
  /** The playhead is far enough inside it for both halves to be usable. */
  canSplit: boolean;
  /** Cut it in two at the playhead. */
  onSplit: () => void;
  /** A copy straight after it. */
  onDuplicate: () => void;
  onDone: () => void;
}) {
  const [tab, setTab] = useState<Tab>("timing");
  const title = layer?.kind === "draw" ? "Drawing" : "Sticker";
  if (!layer) {
    return (
      <StudioSheet title={title} onDone={onDone}>
        <EmptyHint>Tap a sticker on the preview or the timeline.</EmptyHint>
      </StudioSheet>
    );
  }
  return (
    <StudioSheet
      title={title}
      onDone={onDone}
      onDelete={onDelete}
      deleteLabel={`Delete ${title.toLowerCase()}`}
    >
      <PanelTabs<Tab>
        tabs={[
          { id: "timing", label: "Timing" },
          { id: "motion", label: "Entrance" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "timing" ? (
        <TimingRow
          start={layer.startTime}
          end={layer.endTime}
          canSplit={canSplit}
          onStartHere={() =>
            onPatch({
              startTime: Math.min(currentTime, layer.endTime - 0.3),
            } as Partial<TimedLayer>)
          }
          onEndHere={() =>
            onPatch({
              endTime: Math.max(currentTime, layer.startTime + 0.3),
            } as Partial<TimedLayer>)
          }
          onSplit={onSplit}
          onDuplicate={onDuplicate}
        />
      ) : (
        <AnimRow
          value={layer.anim}
          withTypewriter={false}
          onChange={(anim) => onPatch({ anim } as Partial<TimedLayer>)}
        />
      )}
    </StudioSheet>
  );
}

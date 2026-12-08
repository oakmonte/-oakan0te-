import { ArrowRightFromLine, ArrowRightToLine, Copy, Scissors } from "lucide-react";
import { OptionTile } from "../controls";
import { formatTimecode } from "@/lib/studio/types";

// When a caption, sticker or tag is on screen, said as two times, and the four
// things people do to that: pull its start or end to the playhead, cut it in
// two there, or make another straight after it. Dragging its chip on the
// timeline still works for fine moves; these are the ones that don't need
// a steady finger.
export function TimingRow({
  start,
  end,
  canSplit,
  onStartHere,
  onEndHere,
  onSplit,
  onDuplicate,
}: {
  start: number;
  end: number;
  /** The playhead is far enough inside it for both halves to be usable. */
  canSplit: boolean;
  onStartHere: () => void;
  onEndHere: () => void;
  onSplit: () => void;
  onDuplicate: () => void;
}) {
  return (
    <>
      <div className="flex h-8 items-center justify-between">
        <span className="text-[15px] font-medium text-white/90">On screen</span>
        <span className="text-[15px] font-semibold tabular-nums">
          {formatTimecode(start)} – {formatTimecode(end)}
        </span>
      </div>
      <div className="grid grid-cols-4 gap-2 pb-2 pt-1">
        <OptionTile
          label="Start here"
          icon={<ArrowRightFromLine size={21} />}
          onClick={onStartHere}
        />
        <OptionTile label="End here" icon={<ArrowRightToLine size={21} />} onClick={onEndHere} />
        <OptionTile
          label="Split"
          icon={<Scissors size={21} />}
          onClick={onSplit}
          disabled={!canSplit}
        />
        <OptionTile label="Duplicate" icon={<Copy size={21} />} onClick={onDuplicate} />
      </div>
    </>
  );
}

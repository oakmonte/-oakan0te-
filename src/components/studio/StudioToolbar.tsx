import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Gauge,
  Image as ImageIcon,
  Music2,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
  Trash2,
  Type,
  Unlink,
  Volume2,
  Blend,
  Sticker as StickerIcon,
  ZoomIn,
} from "lucide-react";
import { ToolButton } from "./controls";
import { useArmed } from "./use-armed";

// Two rows, exactly as the reference behaves: the project-level tools until you
// touch a clip, then the clip's own tools. Both scroll horizontally rather than
// wrapping — an editor toolbar that reflows onto two lines moves every button
// under your thumb the moment a new one appears.

export type PrimaryTool = "edit" | "sound" | "text" | "sticker" | "tags" | "canvas" | "cover";
export type ClipTool =
  | "split"
  | "speed"
  | "volume"
  | "separate"
  | "filters"
  | "adjust"
  | "zoom"
  | "transition"
  | "moveLeft"
  | "moveRight"
  | "duplicate"
  | "delete";

const ROW = "flex items-center gap-2.5 overflow-x-auto px-3 py-2 [&::-webkit-scrollbar]:hidden";

export function PrimaryToolbar({ onPick }: { onPick: (tool: PrimaryTool) => void }) {
  return (
    <div className={ROW}>
      {/* Not scissors: Split further down the clip toolbar is the scissors, and
          two different actions sharing one glyph is how people learn to distrust
          a toolbar. */}
      <ToolButton label="Edit" icon={<SquarePen size={22} />} onClick={() => onPick("edit")} />
      <ToolButton label="Sound" icon={<Music2 size={22} />} onClick={() => onPick("sound")} />
      <ToolButton label="Text" icon={<Type size={22} />} onClick={() => onPick("text")} />
      <ToolButton
        label="Stickers"
        icon={<StickerIcon size={22} />}
        onClick={() => onPick("sticker")}
      />
      {/* Product tag switched off 2026-10-20 (Diadem): products are linked when
          posting, not pinned on the video. Restore with Tag in the import.
      <ToolButton label="Product tag" icon={<Tag size={22} />} onClick={() => onPick("tags")} />
      */}
      <ToolButton label="Canvas" icon={<Crop size={22} />} onClick={() => onPick("canvas")} />
      <ToolButton label="Cover" icon={<ImageIcon size={22} />} onClick={() => onPick("cover")} />
    </div>
  );
}

export function ClipToolbar({
  onPick,
  onDone,
  canDetach,
  canDelete,
  isFirstClip,
  canMoveLeft,
  canMoveRight,
}: {
  onPick: (tool: ClipTool) => void;
  /** Back to the project tools. There used to be no way out of this row but
   *  tapping the preview, which nothing on screen suggested. */
  onDone: () => void;
  canDetach: boolean;
  canDelete: boolean;
  isFirstClip: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
}) {
  return (
    <div className={ROW}>
      {/* First and pinned, like the video editor's: the one button in this row
          that isn't about the clip, where a thumb finds it without reading.
          Sticky insets measure from inside the row's padding, so left-0 would
          park this 12px in; -left-3 cancels the px-3 and pins it to the edge. */}
      <div className="sticky -left-3 z-10 -ml-3 shrink-0 bg-black pl-3">
        <ToolButton label="Done" icon={<ChevronDown size={22} />} onClick={onDone} />
      </div>
      <ToolButton label="Split" icon={<Scissors size={22} />} onClick={() => onPick("split")} />
      <ToolButton label="Speed" icon={<Gauge size={22} />} onClick={() => onPick("speed")} />
      {/* Third, not last: at the end of a scrolling row it was the one action
          people looked for and couldn't find. */}
      <DeleteTool onDelete={() => onPick("delete")} disabled={!canDelete} />
      <ToolButton label="Volume" icon={<Volume2 size={22} />} onClick={() => onPick("volume")} />
      <ToolButton
        label="Separate sound"
        icon={<Unlink size={22} />}
        onClick={() => onPick("separate")}
        disabled={!canDetach}
      />
      <ToolButton label="Filters" icon={<Blend size={22} />} onClick={() => onPick("filters")} />
      <ToolButton
        label="Adjust"
        icon={<SlidersHorizontal size={22} />}
        onClick={() => onPick("adjust")}
      />
      <ToolButton label="Zoom" icon={<ZoomIn size={22} />} onClick={() => onPick("zoom")} />
      <ToolButton
        label="Transition"
        icon={<Sparkles size={22} />}
        onClick={() => onPick("transition")}
        disabled={isFirstClip}
      />
      {/* Reorder also exists as a long-press drag on the chip, but a gesture
          with no affordance is a gesture nobody finds — and on touch it has to
          compete with the scroller it lives inside. These always work. */}
      <ToolButton
        label="Move left"
        icon={<ChevronLeft size={22} />}
        onClick={() => onPick("moveLeft")}
        disabled={!canMoveLeft}
      />
      <ToolButton
        label="Move right"
        icon={<ChevronRight size={22} />}
        onClick={() => onPick("moveRight")}
        disabled={!canMoveRight}
      />
      <ToolButton label="Duplicate" icon={<Copy size={22} />} onClick={() => onPick("duplicate")} />
    </div>
  );
}

/** Delete, in two taps: the first turns it red and asks, the second deletes.
 *  It sits third in a row people scroll with their thumb. */
function DeleteTool({ onDelete, disabled }: { onDelete: () => void; disabled: boolean }) {
  const [armed, setArmed] = useArmed();
  return (
    <button
      type="button"
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onDelete();
      }}
      disabled={disabled}
      aria-label={armed ? "Tap again to delete this clip" : "Delete"}
      className="oak-motion-control flex h-[68px] w-[78px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl active:scale-95 disabled:opacity-30"
      style={{
        background: armed ? "#E5484D" : "rgba(255,255,255,0.08)",
        color: armed ? "#fff" : "#FF7A7A",
      }}
    >
      <Trash2 size={22} />
      <span className="whitespace-nowrap text-[13px] font-medium leading-none">
        {armed ? "Sure?" : "Delete"}
      </span>
    </button>
  );
}

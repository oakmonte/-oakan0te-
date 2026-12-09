import { Heart, Check } from "lucide-react";
import LayoutPreview from "./LayoutPreview";
import type { CameraLayout } from "./layout-data";

type LayoutCardProps = {
  layout: CameraLayout;
  selected: boolean;
  saved: boolean;
  onSelect: (id: string) => void;
  onToggleSave: (id: string) => void;
};

// The card and its save heart are two sibling buttons, not one inside the
// other: a button inside a button is invalid HTML (screen readers announced
// one control, and the heart's tap had to be fished out of the card's), and
// the heart used to be a 16px glyph with no target of its own.
export default function LayoutCard({
  layout,
  selected,
  saved,
  onSelect,
  onToggleSave,
}: LayoutCardProps) {
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => onSelect(layout.id)}
        aria-pressed={selected}
        className="oak-motion-surface block w-full overflow-hidden rounded-2xl text-left active:scale-[0.98]"
        style={{
          background: selected ? "#fff" : "rgba(255,255,255,0.08)",
          color: selected ? "#000" : "#fff",
        }}
      >
        <span className="block aspect-square w-full p-2.5">
          <LayoutPreview
            layout={layout}
            // Picked: the frames go solid black on the white card, so the
            // layout still reads (its own pale cells vanish on white).
            renderCell={
              selected ? () => <span className="block h-full w-full bg-black" /> : undefined
            }
          />
        </span>
        <span className="flex h-12 items-center pl-3 pr-12">
          <span className="truncate text-[15px] font-semibold">{layout.name}</span>
        </span>
      </button>

      {selected && (
        <span
          aria-hidden
          className="oak-motion-pop pointer-events-none absolute left-2 top-2 flex h-8 w-8 items-center justify-center rounded-full"
          style={{ background: "#000", color: "#fff", boxShadow: "0 0 0 2px #fff" }}
        >
          <Check size={18} strokeWidth={3} />
        </span>
      )}

      <button
        type="button"
        onClick={() => onToggleSave(layout.id)}
        aria-pressed={saved}
        aria-label={saved ? `Remove ${layout.name} from saved` : `Save ${layout.name}`}
        className="oak-motion-control absolute bottom-0.5 right-0.5 flex h-11 w-11 items-center justify-center rounded-full active:scale-90"
        style={{ color: saved ? "#FF3B5C" : selected ? "#000" : "#fff" }}
      >
        <Heart
          key={saved ? "on" : "off"}
          size={21}
          className={saved ? "oak-motion-pop" : undefined}
          fill={saved ? "currentColor" : "none"}
        />
      </button>
    </div>
  );
}

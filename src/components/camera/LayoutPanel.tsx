import { useState, useEffect } from "react";
import { Heart } from "lucide-react";
import CameraPanel from "./CameraPanel";
import LayoutCard from "./LayoutCard";
import { CAMERA_LAYOUTS, LAYOUT_CATEGORIES, type LayoutCategory } from "./layout-data";
import { ChipRow, Pill } from "@/components/studio/controls";

type LayoutPanelProps = {
  open: boolean;
  value: string;
  savedIds: Set<string>;
  onClose: () => void;
  onChange: (id: string) => void;
  onToggleSave: (id: string) => void;
};

const CATEGORY_LABELS: Record<LayoutCategory, string> = {
  featured: "Featured",
  fashion: "Fashion",
  classic: "Classic",
  magazine: "Magazine",
  saved: "Saved",
};

const PANEL_HEIGHT = 600;

export default function LayoutPanel({
  open,
  value,
  savedIds,
  onClose,
  onChange,
  onToggleSave,
}: LayoutPanelProps) {
  const [category, setCategory] = useState<LayoutCategory>("featured");

  useEffect(() => {
    if (open) setCategory("featured");
  }, [open]);

  const visibleLayouts =
    category === "featured"
      ? CAMERA_LAYOUTS.filter((l) => l.featured)
      : category === "saved"
        ? CAMERA_LAYOUTS.filter((l) => savedIds.has(l.id))
        : CAMERA_LAYOUTS.filter((l) => l.category === category);

  const handleSelect = (id: string) => {
    onChange(id);
    onClose();
  };

  return (
    <CameraPanel
      open={open}
      onClose={onClose}
      title="Layout"
      height={PANEL_HEIGHT}
      // Pinned, so the tabs stay put while the cards scroll under them.
      toolbar={
        <ChipRow>
          {LAYOUT_CATEGORIES.map((cat) => (
            <Pill key={cat} active={cat === category} onClick={() => setCategory(cat)}>
              {cat === "saved" && (
                <Heart size={16} fill={savedIds.size > 0 ? "currentColor" : "none"} />
              )}
              {CATEGORY_LABELS[cat]}
            </Pill>
          ))}
        </ChipRow>
      }
    >
      {visibleLayouts.length === 0 ? (
        <p className="px-6 py-14 text-center text-[15px] leading-snug text-white/80">
          {category === "saved"
            ? "Nothing saved yet. Tap the heart on a layout to keep it here."
            : "No layouts here yet."}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 pb-3 pt-1">
          {visibleLayouts.map((layout) => (
            <LayoutCard
              key={layout.id}
              layout={layout}
              selected={layout.id === value}
              saved={savedIds.has(layout.id)}
              onSelect={handleSelect}
              onToggleSave={onToggleSave}
            />
          ))}
        </div>
      )}
    </CameraPanel>
  );
}

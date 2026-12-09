import CameraPanel from "./CameraPanel";

export type CameraRatio = "9:16" | "3:4" | "1:1" | "4:3" | "16:9";

type RatioPanelProps = {
  open: boolean;
  value: CameraRatio;
  onClose: () => void;
  onChange: (ratio: CameraRatio) => void;
};

// Tallest to widest. Each one is shown as its own shape rather than described
// in a sentence: the outline of the frame says "tall", "square" or "wide"
// before anyone reads a word.
const RATIOS: { value: CameraRatio; name: string; w: number; h: number }[] = [
  { value: "9:16", name: "Full screen", w: 9, h: 16 },
  { value: "3:4", name: "Portrait", w: 3, h: 4 },
  { value: "1:1", name: "Square", w: 1, h: 1 },
  { value: "4:3", name: "Landscape", w: 4, h: 3 },
  { value: "16:9", name: "Wide", w: 16, h: 9 },
];

/** The frame itself, drawn at its ratio inside a fixed box, so the five
 *  compare at a glance down the list. */
function FrameShape({ w, h, selected }: { w: number; h: number; selected: boolean }) {
  const longest = 30;
  const scale = longest / Math.max(w, h);
  return (
    <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center">
      <span
        className="block rounded-[5px] transition-colors duration-200"
        style={{
          width: Math.round(w * scale),
          height: Math.round(h * scale),
          border: `2px solid ${selected ? "#000" : "#fff"}`,
          background: selected ? "#000" : "rgba(255,255,255,0.12)",
        }}
      />
    </span>
  );
}

// 56 header + five 56px rows with 8px between + the home-indicator inset.
const PANEL_HEIGHT = 56 + 5 * 56 + 4 * 8 + 8 + 34;

export default function RatioPanel({ open, value, onClose, onChange }: RatioPanelProps) {
  return (
    <CameraPanel open={open} onClose={onClose} title="Ratio" height={PANEL_HEIGHT}>
      <div className="flex flex-col gap-2 pb-2" role="radiogroup" aria-label="Ratio">
        {RATIOS.map((ratio) => {
          const selected = ratio.value === value;
          return (
            <button
              key={ratio.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => {
                onChange(ratio.value);
                onClose();
              }}
              className="oak-motion-surface flex h-14 w-full items-center gap-3 rounded-2xl pl-2 pr-4 text-left active:scale-[0.98]"
              style={{
                background: selected ? "#fff" : "rgba(255,255,255,0.08)",
                color: selected ? "#000" : "#fff",
              }}
            >
              <FrameShape w={ratio.w} h={ratio.h} selected={selected} />
              <span className="min-w-0 flex-1 truncate text-[17px] font-semibold">
                {ratio.name}
              </span>
              <span
                className="text-[15px] font-semibold tabular-nums"
                style={{ opacity: selected ? 0.7 : 0.8 }}
              >
                {ratio.value}
              </span>
            </button>
          );
        })}
      </div>
    </CameraPanel>
  );
}

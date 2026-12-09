import { TimerOff } from "lucide-react";
import CameraPanel from "./CameraPanel";

export type CameraTimer = 0 | 3 | 5 | 10;

type TimerPanelProps = {
  open: boolean;
  value: CameraTimer;
  onClose: () => void;
  onChange: (value: CameraTimer) => void;
};

const OPTIONS: CameraTimer[] = [0, 3, 5, 10];

// 56 header + the line (20 + 14 below it) + 88px tiles + 8 + the home-indicator inset.
const PANEL_HEIGHT = 56 + 34 + 88 + 8 + 34;

export default function TimerPanel({ open, value, onClose, onChange }: TimerPanelProps) {
  return (
    <CameraPanel open={open} onClose={onClose} title="Timer" height={PANEL_HEIGHT}>
      {/* One line for what a timer is for, instead of a sentence under every
          choice: the choices are just numbers. */}
      <p className="pb-3.5 text-[15px] leading-5 text-white/80">
        Counts down before it shoots, so you can get in the shot.
      </p>
      <div className="grid grid-cols-4 gap-2 pb-2" role="radiogroup" aria-label="Timer">
        {OPTIONS.map((seconds) => {
          const selected = seconds === value;
          return (
            <button
              key={seconds}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={seconds === 0 ? "Off" : `${seconds} seconds`}
              onClick={() => {
                onChange(seconds);
                onClose();
              }}
              className="oak-motion-surface flex h-[88px] flex-col items-center justify-center gap-1 rounded-2xl active:scale-95"
              style={{
                background: selected ? "#fff" : "rgba(255,255,255,0.08)",
                color: selected ? "#000" : "#fff",
              }}
            >
              {seconds === 0 ? (
                <>
                  <TimerOff size={30} strokeWidth={2} />
                  <span className="text-[15px] font-semibold">Off</span>
                </>
              ) : (
                <>
                  <span className="text-[34px] font-bold leading-none tabular-nums">{seconds}</span>
                  <span className="text-[14px] font-medium" style={{ opacity: 0.8 }}>
                    seconds
                  </span>
                </>
              )}
            </button>
          );
        })}
      </div>
    </CameraPanel>
  );
}

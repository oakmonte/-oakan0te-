import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Square } from "lucide-react";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { blockedContentMessage, findBlockedContent } from "@/lib/content-policy";
import { ActionButton, ChipRow, PanelTabs, Pill, StudioSheet } from "../controls";
import { AnimRow } from "./AnimRow";
import { TimingRow } from "./TimingRow";
import type { TextLayer } from "@/lib/after-shot-layers";
import type { TimedLayer } from "@/lib/studio/types";

// Timed captions. The difference from the after-shot text tool is timing: a
// studio caption exists between two instants rather than for the whole clip,
// which is what lets a size or a price appear exactly when the garment does.
//
// Once a caption exists the panel shows one part at a time — Style, Timing,
// Entrance — rather than stacking fonts, colours, two sliders, entrances and
// five actions into a sheet taller than the video it was editing.

const FONTS = [
  { id: "'SF Pro', system-ui, sans-serif", label: "Sans" },
  { id: "Georgia, 'Times New Roman', serif", label: "Serif" },
  { id: "'Courier New', monospace", label: "Mono" },
  { id: "Impact, 'Arial Black', sans-serif", label: "Bold" },
];

const COLORS = ["#FFFFFF", "#000000", "#F4C7B8", "#D8B24B", "#6366F1", "#FF4D6D", "#2AAE9A"];
const COLOR_NAMES: Record<string, string> = {
  "#FFFFFF": "white",
  "#000000": "black",
  "#F4C7B8": "blush",
  "#D8B24B": "gold",
  "#6366F1": "indigo",
  "#FF4D6D": "pink",
  "#2AAE9A": "green",
};

type Tab = "style" | "timing" | "motion";

/** 17px, so iOS doesn't zoom the page on focus and it reads at arm's length. */
const FIELD =
  "w-full resize-none rounded-2xl bg-white/10 px-4 py-3 text-[17px] leading-snug outline-none placeholder:text-white/50";

export function TextPanel({
  layer,
  currentTime,
  onAdd,
  onPatch,
  onDelete,
  canSplit,
  onSplit,
  onDuplicate,
  onDone,
}: {
  layer: TimedLayer | null;
  currentTime: number;
  onAdd: (content: string) => void;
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
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [focused, setFocused] = useState(false);
  const inset = useKeyboardInset(focused);
  const isText = layer?.kind === "text";
  const text = isText ? (layer as TextLayer & TimedLayer) : null;
  const [tab, setTab] = useState<Tab>("style");

  // The draft in the "add" box, mirrored into state purely so the rule can see
  // it — the textarea itself stays uncontrolled, which is what lets Enter clear
  // it without a round trip.
  const [draft, setDraft] = useState("");
  const blocked = useMemo(() => findBlockedContent(text ? text.content : draft), [text, draft]);

  useEffect(() => {
    if (!layer) inputRef.current?.focus();
  }, [layer]);

  /** Puts what's typed on the video at the playhead. Nothing goes on the
   *  timeline that couldn't stay there — the note under the box says why. */
  const place = () => {
    const box = inputRef.current;
    const value = (box?.value ?? draft).trim();
    if (!value || findBlockedContent(value).length > 0) return;
    onAdd(value);
    if (box) box.value = "";
    setDraft("");
  };

  return (
    <div style={{ paddingBottom: inset }}>
      {/* A caption already on the timeline can still be edited into something
          that isn't allowed, so the gate is Done rather than the keystroke —
          fixing a typo must never be the thing that's blocked. Delete is right
          there in the same sheet if they'd rather drop it. */}
      <StudioSheet
        title="Text"
        // Done places what's typed in the add box, the same as Enter. It used
        // to only close the sheet, so the caption just vanished.
        onDone={() => {
          const value = draft.trim();
          if (!text && value && blocked.length === 0) onAdd(value);
          onDone();
        }}
        doneDisabled={blocked.length > 0}
        onDelete={text ? onDelete : undefined}
        deleteLabel="Delete this text"
      >
        {!text ? (
          <div className="pb-1">
            <textarea
              ref={inputRef}
              rows={2}
              placeholder="Type your text"
              aria-label="Text to add"
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  place();
                }
              }}
              className={FIELD}
            />
            {blocked.length > 0 && <BlockedNote message={blockedContentMessage(blocked)} />}
            <div className="pt-2">
              <ActionButton
                icon={<Plus size={19} />}
                onClick={place}
                disabled={!draft.trim() || blocked.length > 0}
              >
                Add text
              </ActionButton>
            </div>
          </div>
        ) : (
          <>
            <textarea
              value={text.content}
              rows={Math.min(3, text.content.split("\n").length)}
              aria-label="Text"
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onChange={(e) => onPatch({ content: e.target.value } as Partial<TimedLayer>)}
              className={`${FIELD} mb-3`}
            />
            {blocked.length > 0 && <BlockedNote message={blockedContentMessage(blocked)} />}

            <PanelTabs<Tab>
              tabs={[
                { id: "style", label: "Style" },
                { id: "timing", label: "Timing" },
                { id: "motion", label: "Entrance" },
              ]}
              value={tab}
              onChange={setTab}
            />

            {tab === "style" && (
              <>
                <ChipRow>
                  {FONTS.map((font) => (
                    <Pill
                      key={font.id}
                      active={text.font === font.id}
                      onClick={() => onPatch({ font: font.id } as Partial<TimedLayer>)}
                    >
                      <span style={{ fontFamily: font.id }}>{font.label}</span>
                    </Pill>
                  ))}
                  <Pill
                    active={text.boxColor !== null}
                    onClick={() =>
                      onPatch({
                        boxColor: text.boxColor ? null : "rgba(0,0,0,0.55)",
                      } as Partial<TimedLayer>)
                    }
                  >
                    <Square size={16} fill={text.boxColor ? "currentColor" : "none"} /> Background
                  </Pill>
                </ChipRow>
                <div className="-mx-4 flex gap-1 overflow-x-auto px-3 pb-2 [&::-webkit-scrollbar]:hidden">
                  {COLORS.map((color) => {
                    const active = text.color === color;
                    return (
                      // A 44px target around a 32px swatch, so neighbours
                      // don't share a thumb.
                      <button
                        key={color}
                        type="button"
                        onClick={() => onPatch({ color } as Partial<TimedLayer>)}
                        aria-label={`Text colour ${COLOR_NAMES[color] ?? color}`}
                        aria-pressed={active}
                        className="flex h-11 w-11 shrink-0 items-center justify-center active:scale-90"
                      >
                        <span
                          className="block h-8 w-8 rounded-full"
                          style={{
                            background: color,
                            boxShadow: active
                              ? "0 0 0 2.5px #0E0E0F, 0 0 0 5px #fff"
                              : "inset 0 0 0 1px rgba(255,255,255,0.3)",
                          }}
                        />
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {tab === "timing" && (
              <TimingRow
                start={text.startTime}
                end={text.endTime}
                canSplit={canSplit}
                onStartHere={() =>
                  onPatch({
                    startTime: Math.min(currentTime, text.endTime - 0.1),
                  } as Partial<TimedLayer>)
                }
                onEndHere={() =>
                  onPatch({
                    endTime: Math.max(currentTime, text.startTime + 0.1),
                  } as Partial<TimedLayer>)
                }
                onSplit={onSplit}
                onDuplicate={onDuplicate}
              />
            )}

            {tab === "motion" && (
              <AnimRow
                value={text.anim}
                withTypewriter
                onChange={(anim) => onPatch({ anim } as Partial<TimedLayer>)}
              />
            )}
          </>
        )}
      </StudioSheet>
    </div>
  );
}

function BlockedNote({ message }: { message: string }) {
  return <p className="pb-1 pt-2 text-[14px] leading-snug text-amber-300">{message}</p>;
}

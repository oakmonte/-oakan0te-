import { useState } from "react";
import { FlipHorizontal2, Tag } from "lucide-react";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { ActionButton, StudioSheet } from "../controls";
import { TimingRow } from "./TimingRow";
import type { ProductPin } from "@/lib/studio/types";

// Shoppable tags — the one thing in this editor that only makes sense inside a
// marketplace. A pin is a garment, a price and a stretch of time, anchored to a
// point in the frame; it bakes into the video so the tag survives every re-share
// off-platform, which is the whole reason to put it in the pixels rather than in
// an interactive layer on top.
//
// Switched off in the toolbar since 2026-10-20 (products are linked when
// posting); kept working for when it comes back.
//
// Titles and prices are typed for now. Real store scoping exists now
// (useActiveStoreId in src/hooks/use-own-store.ts) — this should read the
// seller's own catalogue through it and carry the product id through, so a
// tap on the finished post can deep-link to the listing.

const FIELD =
  "min-w-0 rounded-2xl bg-white/10 px-4 py-3 text-[17px] outline-none placeholder:text-white/50";

export function PinPanel({
  pin,
  currentTime,
  onAdd,
  onPatch,
  onDelete,
  canSplit,
  onSplit,
  onDuplicate,
  onDone,
}: {
  pin: ProductPin | null;
  currentTime: number;
  onAdd: (title: string, price: string) => void;
  onPatch: (patch: Partial<ProductPin>) => void;
  onDelete: () => void;
  /** The playhead is far enough inside it for both halves to be usable. */
  canSplit: boolean;
  /** Cut it in two at the playhead. */
  onSplit: () => void;
  /** A copy straight after it. */
  onDuplicate: () => void;
  onDone: () => void;
}) {
  const [title, setTitle] = useState("");
  const [price, setPrice] = useState("");
  const [focused, setFocused] = useState(false);
  const inset = useKeyboardInset(focused);
  const focus = { onFocus: () => setFocused(true), onBlur: () => setFocused(false) };

  return (
    <div style={{ paddingBottom: inset }}>
      <StudioSheet
        title="Product tag"
        onDone={onDone}
        onDelete={pin ? onDelete : undefined}
        deleteLabel="Delete this tag"
      >
        {!pin ? (
          <div className="pb-1">
            <div className="flex gap-2">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                {...focus}
                placeholder="Item name"
                aria-label="Item name"
                className={`${FIELD} flex-1`}
              />
              <input
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                {...focus}
                placeholder="₦0"
                aria-label="Price"
                inputMode="decimal"
                className={`${FIELD} w-28`}
              />
            </div>
            <div className="pt-2">
              <ActionButton
                icon={<Tag size={18} />}
                onClick={() => {
                  const name = title.trim();
                  if (!name) return;
                  onAdd(name, price.trim());
                  setTitle("");
                  setPrice("");
                }}
                disabled={!title.trim()}
              >
                Add tag here
              </ActionButton>
            </div>
          </div>
        ) : (
          <>
            <div className="flex gap-2 pb-3">
              <input
                value={pin.title}
                onChange={(e) => onPatch({ title: e.target.value })}
                {...focus}
                aria-label="Item name"
                className={`${FIELD} flex-1`}
              />
              <input
                value={pin.price}
                onChange={(e) => onPatch({ price: e.target.value })}
                {...focus}
                aria-label="Price"
                inputMode="decimal"
                className={`${FIELD} w-28`}
              />
            </div>
            <TimingRow
              start={pin.startTime}
              end={pin.endTime}
              canSplit={canSplit}
              onStartHere={() => onPatch({ startTime: Math.min(currentTime, pin.endTime - 0.1) })}
              onEndHere={() => onPatch({ endTime: Math.max(currentTime, pin.startTime + 0.1) })}
              onSplit={onSplit}
              onDuplicate={onDuplicate}
            />
            <div className="pb-1">
              <ActionButton
                tone="secondary"
                icon={<FlipHorizontal2 size={18} />}
                onClick={() => onPatch({ side: pin.side === "right" ? "left" : "right" })}
              >
                Label on the {pin.side === "right" ? "left" : "right"}
              </ActionButton>
            </div>
          </>
        )}
      </StudioSheet>
    </div>
  );
}

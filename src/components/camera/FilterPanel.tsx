import { useEffect, useRef, useState } from "react";
import { Check, Heart, RotateCcw } from "lucide-react";
import CameraPanel from "./CameraPanel";
import {
  CAMERA_FILTERS,
  FILTER_CATEGORIES,
  isNoopFilter,
  type FilterCategory,
  type CameraFilter,
} from "./filter-data";
import { useFilterThumbnail } from "@/lib/filter-thumbnail";
import { ChipRow, Pill, StudioSlider } from "@/components/studio/controls";

type FilterPanelProps = {
  open: boolean;
  selectedId: string;
  /** Committed intensity (0..100) for selectedId. Defaults to the filter's
   *  own default the moment a new filter is picked — this is only for
   *  resuming a previously-dialed-in value when reopening the panel. */
  intensity: number;
  favoriteIds: Set<string>;
  onClose: () => void;
  onPreview: (id: string, intensity: number) => void;
  onApply: (id: string, intensity: number) => void;
  onToggleFavorite: (id: string) => void;
};

const CATEGORY_LABELS: Record<FilterCategory, string> = {
  favorites: "Favorites",
  style: "Style",
  portrait: "Portrait",
  mood: "Mood",
  night: "Night",
  food: "Food",
  pet: "Pet",
  pro: "Pro",
  film: "Film",
  vintage: "Vintage",
  bw: "B&W",
  lifestyle: "Lifestyle",
  creative: "Creative",
};

// Exported so callers that need to reserve preview space above this sheet
// (create.after-shot.index.tsx, create.photo-editor.tsx, create.video-editor.tsx)
// size against the same number instead of guessing their own — CameraPanel
// clamps its rendered height to `min(PANEL_HEIGHT, 78dvh)`, so reserving
// PANEL_HEIGHT is always enough. It is the header (56) + category chips (56) +
// filter strip (100) + strength row (80), plus the home-indicator inset (34 on
// an iPhone app) — keep it in step if a row is added.
export const PANEL_HEIGHT = 330;

// "natural" is every editor's "no filter" (the after-shot context, the photo
// carousel and the camera all default to it) and isn't in CAMERA_FILTERS; the
// two "Natural" tiles (Style, Portrait) are real entries that do nothing. All
// three mean "no filter" here, and picking any of them commits "natural".
const NO_FILTER = "natural";
// What a "no filter" PREVIEW is sent as: a real entry that does nothing. The
// photo and video editors look a preview id up in CAMERA_FILTERS and, not
// finding "natural" there, carried on showing the old filter.
const NO_FILTER_PREVIEW = "natural-style";

const findFilter = (id: string) => CAMERA_FILTERS.find((f) => f.id === id);
const isNone = (id: string) => {
  const f = findFilter(id);
  return !f || isNoopFilter(f, f.intensity);
};

/** The tab that shows what's already on: the favorites if it's one of them,
 *  otherwise its own category, so the pick is right there, highlighted. */
function openingCategory(id: string, favoriteIds: Set<string>): FilterCategory {
  if (favoriteIds.has(id)) return "favorites";
  const f = findFilter(id);
  if (f && !isNone(id)) return f.category;
  return favoriteIds.size > 0 ? "favorites" : "style";
}

/** A real baked preview of the filter's actual grade, not a CSS-filtered
 *  static image — see filter-thumbnail.ts. Shows the swatch color as a
 *  skeleton until the bake resolves. Always shown at the filter's own
 *  default intensity — this is for browsing/picking, not a live readout of
 *  the strength slider below. */
function FilterThumb({
  filter,
  active,
  favorite,
}: {
  filter: CameraFilter;
  active: boolean;
  favorite: boolean;
}) {
  const thumb = useFilterThumbnail(filter);
  return (
    <span
      className="relative block h-16 w-16 rounded-xl bg-cover bg-center transition-shadow duration-200"
      style={{
        backgroundColor: filter.thumbnailColor,
        backgroundImage: thumb ? `url(${thumb})` : undefined,
        boxShadow: active ? "0 0 0 2.5px #fff" : "inset 0 0 0 1px rgba(255,255,255,0.15)",
      }}
    >
      {active && (
        <span className="oak-motion-pop absolute inset-0 flex items-center justify-center">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-black/45">
            <Check size={17} strokeWidth={2.75} color="#fff" />
          </span>
        </span>
      )}
      {favorite && (
        <span
          aria-hidden
          className="absolute -right-1 -top-1 flex h-[18px] w-[18px] items-center justify-center rounded-full"
          style={{ background: "#FF3B5C", boxShadow: "0 0 0 2px #0E0E0F" }}
        >
          <Heart size={10} fill="#fff" strokeWidth={0} />
        </span>
      )}
    </span>
  );
}

export default function FilterPanel({
  open,
  selectedId,
  intensity,
  favoriteIds,
  onClose,
  onPreview,
  onApply,
  onToggleFavorite,
}: FilterPanelProps) {
  const [category, setCategory] = useState<FilterCategory>("style");
  const stripRef = useRef<HTMLDivElement | null>(null);

  // null means "no local override" — activeId/activeIntensity fall back to
  // the committed props.
  const [preview, setPreview] = useState<{ id: string; intensity: number } | null>(null);

  // Snapshot the committed filter+intensity on open, so closing without
  // Done (backdrop tap, back gesture, swipe down) can revert the live
  // preview cleanly.
  const committedOnOpenRef = useRef({ id: selectedId, intensity });

  // On OPEN only. The camera page feeds every preview straight back in as
  // `selectedId`; re-running this on that change re-took the snapshot (so
  // backing out no longer undid anything) and threw the strip back to the
  // first tab after every pick outside it.
  useEffect(() => {
    if (!open) return;
    committedOnOpenRef.current = { id: selectedId, intensity };
    setPreview(null);
    setCategory(openingCategory(selectedId, favoriteIds));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const activeId = preview?.id ?? selectedId;
  const activeIntensity = preview?.intensity ?? intensity;
  const activeFilter = isNone(activeId) ? undefined : findFilter(activeId);
  const favorited = !!activeFilter && favoriteIds.has(activeFilter.id);

  // Bring the pick into view when the sheet opens or the tab changes.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const strip = stripRef.current;
      const tile = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!strip) return;
      strip.scrollLeft = tile ? tile.offsetLeft - (strip.clientWidth - tile.offsetWidth) / 2 : 0;
    });
    return () => cancelAnimationFrame(frame);
    // Deliberately not on every pick: a tap mustn't yank the strip sideways.
  }, [open, category]);

  const visibleFilters =
    category === "favorites"
      ? CAMERA_FILTERS.filter((f) => favoriteIds.has(f.id))
      : CAMERA_FILTERS.filter((f) => f.category === category);

  const choose = (filter: CameraFilter | null) => {
    if (!filter || isNoopFilter(filter, filter.intensity)) {
      setPreview({ id: NO_FILTER, intensity: 100 });
      onPreview(NO_FILTER_PREVIEW, 100);
      return;
    }
    const next = { id: filter.id, intensity: filter.intensity };
    setPreview(next);
    onPreview(next.id, next.intensity);
  };

  const handleIntensity = (value: number) => {
    if (!activeFilter) return;
    const next = { id: activeFilter.id, intensity: value };
    setPreview(next);
    onPreview(next.id, next.intensity);
  };

  const handleDiscardAndClose = () => {
    const committed = committedOnOpenRef.current;
    if (preview && (preview.id !== committed.id || preview.intensity !== committed.intensity)) {
      // Put back what was there. Through onApply rather than onPreview: every
      // host clears its preview state in onApply, and a preview left set to
      // the old filter followed the seller onto the next photo in a carousel,
      // showing a look that photo didn't have and wouldn't export with.
      onApply(committed.id, committed.intensity);
    }
    onClose();
  };

  const handleApply = () => {
    onApply(isNone(activeId) ? NO_FILTER : activeId, activeIntensity);
    onClose();
  };

  return (
    <CameraPanel
      open={open}
      onClose={handleDiscardAndClose}
      title="Filters"
      height={PANEL_HEIGHT}
      actions={
        <>
          <button
            type="button"
            onClick={() => choose(null)}
            disabled={isNone(activeId)}
            className="oak-motion-control flex h-11 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium text-white/85 active:scale-95 disabled:opacity-30"
          >
            <RotateCcw size={16} /> Reset
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="oak-motion-control flex h-11 items-center gap-1.5 rounded-full bg-white pl-3.5 pr-4 text-[15px] font-semibold text-black active:scale-95"
          >
            <Check size={17} strokeWidth={2.5} /> Done
          </button>
        </>
      }
    >
      <ChipRow>
        {FILTER_CATEGORIES.map((cat) => (
          <Pill
            key={cat}
            active={cat === category}
            // Only changes which filters are shown. Picking the first one in
            // the tab as well replaced whatever was already picked, so merely
            // browsing looked like filters weren't sticking.
            onClick={() => setCategory(cat)}
          >
            {cat === "favorites" && (
              <Heart size={16} fill={favoriteIds.size > 0 ? "currentColor" : "none"} />
            )}
            {CATEGORY_LABELS[cat]}
          </Pill>
        ))}
      </ChipRow>

      <div
        ref={stripRef}
        className="relative -mx-4 flex h-[100px] gap-2 overflow-x-auto px-4 pb-3 [&::-webkit-scrollbar]:hidden"
        style={{ scrollbarWidth: "none" }}
      >
        {visibleFilters.length === 0 ? (
          <p className="flex w-full items-center justify-center px-4 text-center text-[15px] leading-snug text-white/80">
            {category === "favorites"
              ? "No favorites yet. Pick a filter, then tap the heart to keep it here."
              : "No filters here yet."}
          </p>
        ) : (
          visibleFilters.map((f) => {
            const selected = f.id === activeId || (isNone(activeId) && isNone(f.id));
            return (
              <button
                key={f.id}
                type="button"
                data-filter-id={f.id}
                aria-pressed={selected}
                onClick={() => choose(f)}
                className="oak-motion-control flex w-[72px] shrink-0 flex-col items-center gap-1.5 pt-1 active:scale-95"
              >
                <FilterThumb filter={f} active={selected} favorite={favoriteIds.has(f.id)} />
                <span
                  className={`w-full truncate text-center text-[14px] leading-tight ${
                    selected ? "font-semibold text-white" : "text-white/85"
                  }`}
                >
                  {f.name}
                </span>
              </button>
            );
          })
        )}
      </div>

      {activeFilter ? (
        <div className="flex items-end gap-3">
          <div className="min-w-0 flex-1">
            <StudioSlider
              label={activeFilter.name}
              value={activeIntensity}
              min={0}
              max={100}
              format={(v) => `${Math.round(v)}%`}
              resetTo={activeFilter.intensity}
              onChange={handleIntensity}
            />
          </div>
          <button
            type="button"
            onClick={() => onToggleFavorite(activeFilter.id)}
            aria-pressed={favorited}
            aria-label={
              favorited
                ? `Remove ${activeFilter.name} from favorites`
                : `Add ${activeFilter.name} to favorites`
            }
            className="oak-motion-control flex h-11 w-11 shrink-0 items-center justify-center rounded-full active:scale-90"
            style={{ background: "rgba(255,255,255,0.10)" }}
          >
            <Heart
              // Re-keyed so the heart pops each time it's turned on.
              key={favorited ? "on" : "off"}
              size={21}
              className={favorited ? "oak-motion-pop" : undefined}
              color={favorited ? "#FF3B5C" : "#fff"}
              fill={favorited ? "#FF3B5C" : "none"}
            />
          </button>
        </div>
      ) : (
        <p className="flex h-20 items-center justify-center text-center text-[15px] text-white/80">
          Tap a filter to try it.
        </p>
      )}
    </CameraPanel>
  );
}

import { useState } from "react";
import { PageSheet } from "@/components/PageSheet";
import { X } from "lucide-react";
import type { WeightEstimate } from "@/lib/weight-estimate";
import { NECESSITIES_ENABLED } from "@/lib/product-form-flags";
import { formatGrams, WEIGHT_PRESETS } from "@/lib/typical-weight";

/** Per-SKU shipping weight editor -- same split as InventorySheet (a
 *  "regular" product's single implicit variant vs. each row in the variant
 *  matrix). Purely a local-state editor: the page-level Save persists it,
 *  same as every other field in this form.
 *
 *  `estimate` is a rough auto-guess from size measurements + material (see
 *  weight-estimate.ts), computed by the caller since it needs category/chart
 *  context this sheet doesn't have. Filling it in is an explicit tap on
 *  "Estimate weight" rather than a silent pre-fill on open, so a seller
 *  always knows where a number in this field came from.
 *
 *  The button is always offered, even when no estimate can be produced --
 *  hiding it (the old behaviour) made every failure look identical to the
 *  feature not existing, with no way for a seller to tell "I haven't filled
 *  in the size chart yet" apart from "suede can't be estimated at all".
 *  Tapping it in that state shows the reason instead of a number. */
export function WeightSheet({
  productLabel,
  initial,
  estimate,
  onSave,
  onClose,
}: {
  productLabel?: string;
  initial: number | null;
  estimate: WeightEstimate;
  onSave: (grams: number | null) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial != null ? String(initial) : "");
  const [blocked, setBlocked] = useState<string | null>(null);
  const isEstimate = estimate.grams != null && value === String(estimate.grams);

  function applyEstimate() {
    if (estimate.grams == null) {
      setBlocked(estimate.reason);
      return;
    }
    setBlocked(null);
    setValue(String(estimate.grams));
  }

  function handleSave() {
    const trimmed = value.trim();
    onSave(trimmed ? Math.max(0, Math.round(Number(trimmed))) : null);
  }

  return (
    <PageSheet
      onClose={onClose}
      className="sheet-column bg-white flex flex-col animate-in fade-in slide-in-from-bottom-6 duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)]"
    >
      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-gray-300 px-4 pt-4 pb-3 flex flex-col items-center shrink-0 relative">
        <button
          onClick={onClose}
          type="button"
          className="absolute left-4 top-4 p-1.5 rounded-full bg-gray-100"
        >
          <X size={16} className="text-gray-600" />
        </button>
        <span className="font-semibold text-[16px] text-gray-900">Weight</span>
        {productLabel && <span className="text-xs text-gray-400 mt-0.5">{productLabel}</span>}
      </div>

      <div className="flex-1 px-4 py-5">
        <p className="text-xs text-gray-400 mb-3">
          How much one weighs, packed to send. Couriers price delivery by it.
        </p>
        <div className="flex items-center gap-2 border border-gray-500 rounded-xl px-4 py-4 focus-within:border-gray-800">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="0"
            className="flex-1 text-2xl font-semibold text-gray-900 outline-none min-w-0"
          />
          <span className="text-sm text-gray-400">g</span>
        </div>
        <p className="mt-5 text-[13px] text-gray-500">No scale? Pick the closest:</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {WEIGHT_PRESETS.map((p) => {
            const picked = value === String(p.grams);
            return (
              <button
                key={p.label}
                type="button"
                aria-pressed={picked}
                onClick={() => setValue(String(p.grams))}
                className={`min-h-11 rounded-full border px-4 text-[14px] oak-motion-control ${
                  picked ? "border-black bg-black text-white" : "border-gray-400 text-gray-900"
                }`}
              >
                {p.label}{" "}
                <span className={picked ? "text-white/70" : "text-gray-400"}>
                  {formatGrams(p.grams)}
                </span>
              </button>
            );
          })}
        </div>
        {/* Estimates from the size chart and material, both parked with the
            rest of Necessities (NECESSITIES_ENABLED, see PARKED.md). */}
        {NECESSITIES_ENABLED && (
          <>
            <button
              type="button"
              onClick={applyEstimate}
              className="mt-3 text-xs font-medium text-gray-900 border border-gray-500 rounded-full px-3 py-1.5 oak-motion-control"
            >
              Estimate weight
            </button>
            {blocked && (
              <p className="text-xs text-gray-500 mt-2.5 leading-relaxed animate-in fade-in slide-in-from-top-1 duration-200">
                {blocked}
              </p>
            )}
          </>
        )}
        {NECESSITIES_ENABLED && isEstimate && (
          <p className="text-xs text-gray-400 mt-2">
            Estimated from this size's measurements and material — a rough starting figure, not a
            weighed one. Edit if it's off.
          </p>
        )}
      </div>

      <div className="sticky bottom-0 z-20 px-4 pt-3 oak-safe-bottom border-t border-gray-300 bg-white shrink-0">
        <button
          type="button"
          onClick={handleSave}
          className="w-full bg-black text-white text-sm font-medium rounded-full py-3.5"
        >
          Save
        </button>
      </div>
    </PageSheet>
  );
}

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { WeightSheet } from "./WeightSheet";
import type { WeightEstimate } from "@/lib/weight-estimate";
import { formatGrams, typicalWeightGrams } from "@/lib/typical-weight";

/** A regular product's weight, as its own optional row. (Variant products set
 *  it on their last variant page; with Necessities on, it's in there.) Left
 *  empty, delivery uses the category's typical weight, and the row says which,
 *  so a seller only opens it when that's wrong. */
export function DeliveryWeightRow({
  grams,
  onChange,
  categoryName,
  title,
  estimate,
}: {
  grams: number | null;
  onChange: (grams: number | null) => void;
  /** products.product_type as it would be saved. */
  categoryName: string | null;
  title: string;
  estimate: WeightEstimate;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full flex items-center justify-between px-4 py-4 text-left"
      >
        <div>
          <p className="text-[15px] font-semibold text-gray-900">
            Weight <span className="font-normal text-gray-400">(optional)</span>
          </p>
          <p className="text-xs text-gray-400 mt-0.5">
            {grams
              ? `${formatGrams(grams)}, used to price delivery`
              : `Delivery is priced at about ${formatGrams(typicalWeightGrams(categoryName, title))}. Tap to change.`}
          </p>
        </div>
        <ChevronRight size={16} className="text-gray-300 shrink-0" />
      </button>
      {open && (
        <WeightSheet
          productLabel={title || undefined}
          initial={grams}
          estimate={estimate}
          onSave={(next) => {
            onChange(next || null);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

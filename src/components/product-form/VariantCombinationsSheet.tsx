import { MAX_VARIANT_PHOTOS } from "@/lib/media-limits";
import type { DeliveryForm } from "@/lib/product-delivery";
import { useEffect, useRef, useState } from "react";
import { PageSheet } from "@/components/PageSheet";
import type { WeightEstimate } from "@/lib/weight-estimate";
import { Check, ChevronLeft, ImageIcon, X, ChevronRight } from "lucide-react";
import type { VariantOption, VariantRow } from "./VariantMatrixBuilder";
import { weightVolumeValueOf, hasWeightVolumeAxis } from "./variant-combinations";
import { stockTotal } from "./variant-stock";
import { ImageGallery } from "./ImageGallery";
import { DraftImagePickerSheet } from "./DraftImagePickerSheet";
import type { PickedMedia } from "./MediaPickerSheet";
import { ImageSourceSheet, type ImageSource } from "./ImageSourceSheet";
import { InventorySheet, type InventoryValues } from "./InventorySheet";
import { WeightSheet } from "./WeightSheet";
import { VariantName } from "./VariantName";
import { PricingSheet } from "./PricingSheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMultiFilePicker } from "@/hooks/use-file-picker";
import { startBackgroundUpload, onBackgroundUploadDone } from "@/lib/background-upload";
import { cleanPriceDigits, displayPriceWithCommas, padPriceOnBlur } from "@/lib/format-price-input";
import type { VariantInventoryContext } from "@/lib/product-draft-handoff";

// Swaps a background-upload preview url for its real one wherever a row is
// still holding it -- shared by both the per-row and bulk upload-done
// callbacks below, since a bulk-applied preview can end up sitting in every
// selected row (see the bulk callback's own comment for why that path needs
// this too, not just a bulkImages patch).
function swapImageInRow(row: VariantRow, previewUrl: string, url: string): VariantRow {
  if (row.mainImageUrl === previewUrl) return { ...row, mainImageUrl: url };
  if (row.additionalImageUrls?.includes(previewUrl)) {
    return {
      ...row,
      additionalImageUrls: row.additionalImageUrls.map((u) => (u === previewUrl ? url : u)),
    };
  }
  return row;
}

export function VariantCombinationsSheet({
  options,
  rows,
  setRows,
  mainImageUrl,
  additionalImageUrls,
  passFeesToBuyer,
  onChangePassFeesToBuyer,
  delivery,
  onChangeDelivery,
  storeId,
  onCreateLocation,
  estimateWeightForRow,
  initialInventoryContext,
  initialNewLocationId,
  onBack,
  onDone,
}: {
  options: VariantOption[];
  rows: VariantRow[];
  setRows: (fn: (prev: VariantRow[]) => VariantRow[]) => void;
  mainImageUrl: string;
  additionalImageUrls: string[];
  // Product-level pricing policy. Drilled through rather than read per row:
  // one product cannot have variants that disagree about who pays the fee.
  passFeesToBuyer: boolean;
  onChangePassFeesToBuyer: (v: boolean) => void;
  // Product-level delivery setting (product-delivery.ts), edited from any
  // variant's Inventory sheet.
  delivery?: DeliveryForm;
  onChangeDelivery?: (d: DeliveryForm) => void;
  storeId: string;
  onCreateLocation: (context?: VariantInventoryContext) => void;
  estimateWeightForRow: (row: VariantRow) => WeightEstimate;
  // Set together, right after returning from the "Add pickup location"
  // side-trip -- reopens the specific Inventory sheet (row or bulk) with its
  // Edit locations picker already showing, and the new location pre-checked
  // at 0 qty (rows: seeded by the page before this mounts; bulk: seeded
  // below, since bulkInventory has no persisted home to be seeded ahead of
  // time).
  initialInventoryContext?: VariantInventoryContext | null;
  initialNewLocationId?: string | null;
  onBack: () => void;
  onDone: () => void;
}) {
  const baseImages = mainImageUrl
    ? [mainImageUrl, ...additionalImageUrls.filter((u) => u !== mainImageUrl)]
    : additionalImageUrls;
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkPrice, setBulkPrice] = useState("");
  const [bulkCompareAtPrice, setBulkCompareAtPrice] = useState("");
  const [bulkCostPrice, setBulkCostPrice] = useState("");
  const [bulkPriceOpen, setBulkPriceOpen] = useState(false);
  // Which box the pricing sheet opens on: the Cost price buttons land on cost.
  const [priceFocus, setPriceFocus] = useState<"price" | "cost">("price");
  const [bulkWeight, setBulkWeight] = useState("");
  // null = untouched this session (nothing to apply). Holds a real
  // InventoryValues rather than a bare number -- the seller picks actual
  // locations via the same InventorySheet a real variant row uses, not a
  // number typed into a box with no locations attached to it. Restored from
  // whatever was already toggled/checked in that sheet before the seller
  // tapped "Add pickup location" (initialInventoryContext.pending -- this box
  // itself isn't part of the persisted draft, but the in-progress sheet
  // values riding along with the location-creation side-trip are), plus the
  // just-created location pre-checked at 0.
  const [bulkInventory, setBulkInventory] = useState<InventoryValues | null>(() => {
    if (initialInventoryContext?.kind !== "bulk") return null;
    const base = initialInventoryContext.pending;
    if (!initialNewLocationId || initialNewLocationId in base.locationQuantities) return base;
    return {
      ...base,
      locationQuantities: { ...base.locationQuantities, [initialNewLocationId]: 0 },
    };
  });
  const [bulkInventoryOpen, setBulkInventoryOpen] = useState(
    () => initialInventoryContext?.kind === "bulk",
  );
  // images[0] is the main image, the rest are additional -- same shape as a
  // row's own mainImageUrl/additionalImageUrls, so applying it is a direct
  // copy rather than a reshape.
  const [bulkImages, setBulkImages] = useState<string[]>([]);
  const [bulkImagePickerOpen, setBulkImagePickerOpen] = useState(false);
  const [imagePickerKey, setImagePickerKey] = useState<string | null>(null);
  const [inventoryKey, setInventoryKey] = useState<string | null>(() =>
    initialInventoryContext?.kind === "row" ? initialInventoryContext.rowKey : null,
  );
  const [weightKey, setWeightKey] = useState<string | null>(null);
  const [priceKey, setPriceKey] = useState<string | null>(null);
  const [showPriceErrors, setShowPriceErrors] = useState(false);

  const optionNames = options
    .filter((o) => o.name.trim() && o.values.length > 0)
    .map((o) => o.name);
  const selected = rows.filter((r) => r.selected);
  const allSelected = rows.length > 0 && selected.length === rows.length;
  const missingPrice = selected.some((r) => !r.price.trim());
  // A warning, not a block: photos can come later, but a variant without one
  // shows the product's cover on the storefront, which is easy to miss.
  const missingImageCount = selected.filter((r) => !r.mainImageUrl.trim()).length;
  const [noImagesWarningOpen, setNoImagesWarningOpen] = useState(false);
  // "Add photos" in that warning: the empty photo buttons blink for a moment
  // (oak-photo-blink) and the first one scrolls into view, so it's obvious
  // where to tap. A counter, so a second tap restarts the blink.
  const [photoHint, setPhotoHint] = useState(0);
  useEffect(() => {
    if (!photoHint) return;
    document
      .querySelector<HTMLElement>('[data-variant-photo-empty="true"]')
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
    const t = window.setTimeout(() => setPhotoHint(0), 2900);
    return () => window.clearTimeout(t);
  }, [photoHint]);
  // An empty locationQuantities isn't "the seller deliberately chose no
  // locations" -- InventorySheet's X button commits the same as Save (its
  // no-locations guard's only way out is "Continue anyway"), so a seller
  // who just peeked at the bulk Inventory sheet and backed out of it can
  // leave bulkInventory non-null with nothing in it. Treating that as a
  // real, deliberate pick to actually apply would silently wipe every
  // selected row's real stock -- so the location half stays gated on this.
  const hasBulkLocationPick =
    !!bulkInventory && Object.keys(bulkInventory.locationQuantities).length > 0;
  // continueSellingOutOfStock, unlike locationQuantities, defaults to false
  // -- so continueSellingOutOfStock===true is never the "just peeked and
  // left everything untouched" case above, and IS a reliable signal of a
  // deliberate choice even with zero locations picked (e.g. explicitly
  // toggling it on, then "Continue anyway" past the no-locations guard).
  // continueSellingOutOfStock===false can't be told apart from "untouched"
  // the same way, so it doesn't widen this on its own.
  const hasBulkInventoryPick = hasBulkLocationPick || !!bulkInventory?.continueSellingOutOfStock;

  // A Weight/Volume option value ("250 g") IS this variant's weight -- there's
  // nothing left to type, and a bulk-applied number would silently overwrite
  // what the seller already declared per row (rows can each carry a different
  // one). Both the bulk box and the per-row box show it read-only instead.
  const weightFromOptions = hasWeightVolumeAxis(options);

  function updateRow(key: string, patch: Partial<VariantRow>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function toggleRow(key: string) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, selected: !r.selected } : r)));
  }

  function toggleAll() {
    const next = !allSelected;
    setRows((prev) => prev.map((r) => ({ ...r, selected: next })));
  }

  // Only overwrite the fields the seller actually filled in, so applying a
  // price doesn't silently wipe stock counts they already entered by hand.
  // Untouched rows they've unchecked are left alone entirely.
  //
  // Inventory is the one exception to "only touch what's filled in": once the
  // seller has gone into the real Inventory picker and hit Save there, that's
  // an explicit, complete answer to "where and how much" -- applying it as a
  // full replacement (including to rows that had no locations picked at all)
  // is what "apply to all" actually means once the input is a real picker
  // rather than a single number. SKU is deliberately not here at all: it's
  // supposed to be unique per variant, so bulk-applying one literal value
  // would hand every selected row the same SKU, which is a correctness bug,
  // not a convenience.
  function applyToAll() {
    const patch: Partial<VariantRow> = {};
    if (bulkPrice.trim()) patch.price = bulkPrice.trim();
    if (bulkCompareAtPrice.trim()) patch.compareAtPrice = bulkCompareAtPrice.trim();
    if (bulkCostPrice.trim()) patch.costPrice = bulkCostPrice.trim();
    // Additional images are only overwritten when the seller actually staged
    // more than one -- a single cover image is a normal "just set the main
    // photo" bulk-apply, and shouldn't silently wipe extra photos a row
    // already had (see the comment above re: not clobbering unfilled fields).
    if (bulkImages.length > 0) patch.mainImageUrl = bulkImages[0];
    // Skipped entirely when the Weight/Volume axis owns weight -- a stale
    // number typed before that axis existed must not clobber it now.
    if (!weightFromOptions && bulkWeight.trim()) {
      const grams = parseFloat(bulkWeight.trim());
      if (!isNaN(grams)) patch.weightGrams = grams;
    }
    // bulkImages.length >= 1 always means patch already has mainImageUrl, so
    // checking patch alone (plus hasBulkInventoryPick) already covers every case.
    if (Object.keys(patch).length === 0 && !hasBulkInventoryPick) return;
    setRows((prev) =>
      prev.map((r) => {
        if (!r.selected) return r;
        const next = { ...r, ...patch };
        // Built per-row rather than sliced once outside the map, so no two
        // rows ever end up pointing at the exact same array instance -- an
        // in-place edit to one row's list would otherwise silently rewrite
        // every other bulk-applied row's list too.
        if (bulkImages.length > 1) next.additionalImageUrls = bulkImages.slice(1);
        // Split so a deliberate continueSellingOutOfStock toggle (which
        // survives with zero locations picked) can apply without ALSO
        // force-clearing a row's real locationQuantities to {} -- only a
        // genuine location pick does that.
        if (bulkInventory) {
          // An untouched default pick only fills in variants that have no
          // locations yet; it never replaces stock a variant already has.
          if (
            hasBulkLocationPick &&
            (!bulkInventory.defaultsOnly || Object.keys(r.locationQuantities).length === 0)
          )
            next.locationQuantities = { ...bulkInventory.locationQuantities };
          if (hasBulkInventoryPick)
            next.continueSellingOutOfStock = bulkInventory.continueSellingOutOfStock;
        }
        return next;
      }),
    );
    setBulkPrice("");
    setBulkCompareAtPrice("");
    setBulkCostPrice("");
    setBulkWeight("");
    setBulkImages([]);
    setBulkInventory(null);
    setBulkOpen(false);
  }

  return (
    <PageSheet onClose={onBack} className="sheet-column bg-white flex flex-col">
      <div className="sticky top-0 z-20 shrink-0 bg-white/95 backdrop-blur border-b border-gray-400 px-4 h-14 flex items-center justify-between">
        <button
          onClick={onBack}
          type="button"
          className="flex items-center gap-1 text-sm text-gray-500 -ml-1"
        >
          <ChevronLeft size={18} />
          Back
        </button>
        <span className="font-semibold text-[15px] absolute left-1/2 -translate-x-1/2">
          Variants
        </span>
        <button
          onClick={() => {
            if (missingPrice) {
              setShowPriceErrors(true);
              return;
            }
            if (missingImageCount > 0) {
              setNoImagesWarningOpen(true);
              return;
            }
            onDone();
          }}
          type="button"
          disabled={selected.length === 0}
          className="text-sm font-medium text-black disabled:text-gray-300"
        >
          Done
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        <p className="px-4 pt-5 text-sm text-gray-500">
          These are all the possible combinations from the options you added. You don't have to
          create all of them — uncheck the ones that don't apply.
        </p>

        <div className="px-4 pt-4 flex items-center justify-between">
          <button type="button" onClick={toggleAll} className="text-xs text-gray-500">
            {allSelected ? "Deselect all" : "Select all"}
          </button>
          <span className="text-xs text-gray-400">
            {selected.length} of {rows.length} selected
          </span>
        </div>

        {/* Overview table — one column per option, scrolls sideways rather than
            squeezing every option into the phone's width. */}
        {optionNames.length > 0 && (
          <div className="mt-3 overflow-x-auto border-y border-gray-400">
            <table className="min-w-full text-left">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-2.5 w-10" />
                  {optionNames.map((n) => (
                    <th
                      key={n}
                      className="px-4 py-2.5 text-xs font-medium text-gray-500 whitespace-nowrap"
                    >
                      {n}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key} className="border-t border-gray-400">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleRow(row.key)}
                        aria-label={`${row.selected ? "Deselect" : "Select"} ${row.options
                          .map((o) => o.value)
                          .join(" / ")}`}
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          row.selected ? "bg-black border-black" : "border-gray-400 bg-white"
                        }`}
                      >
                        {row.selected && <Check size={13} className="text-white" />}
                      </button>
                    </td>
                    {row.options.map((o) => (
                      <td
                        key={o.name}
                        className={`px-4 py-3 text-[15px] whitespace-nowrap ${
                          row.selected ? "text-gray-900" : "text-gray-300"
                        }`}
                      >
                        <VariantName options={[o]} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Per-variant detail, selected rows only — no point asking for a price
            on a combination the seller just said they don't stock. */}
        <div className="px-4 py-5">
          <div className="flex justify-end mt-2 mb-5">
            <button
              type="button"
              onClick={() => setBulkOpen((v) => !v)}
              aria-expanded={bulkOpen}
              className="flex items-center gap-2 whitespace-nowrap active:scale-[0.97] transition-transform duration-150"
            >
              {/* Sized off the screen width so a narrow phone shrinks the
                  row rather than wrapping it onto two lines. */}
              <span className="flex items-center gap-0.5 text-[clamp(9px,2.85vw,13px)] text-gray-600">
                Set parameters for all variants at once
                <ChevronRight
                  className={`size-[1.1em] text-gray-400 transition-transform duration-200 ${bulkOpen ? "rotate-90" : ""}`}
                />
              </span>
              {/* Filled black while the Apply to all card is open below it. */}
              <span
                className={`text-[clamp(10px,3.1vw,14px)] font-medium border rounded-full px-[clamp(10px,3.2vw,16px)] py-[clamp(6px,2.2vw,10px)] transition-colors duration-200 ${
                  bulkOpen ? "bg-black text-white border-black" : "text-gray-900 border-gray-400"
                }`}
              >
                Apply to all
              </span>
            </button>
          </div>

          {showPriceErrors && missingPrice && (
            <p className="text-xs text-red-500 mb-2">
              Add a price to every variant before continuing.
            </p>
          )}

          {/* Opens slowly: the space grows (grid rows 0fr -> 1fr), then the card
              fades and slides in, so the variant cards below are eased down
              rather than shoved. Always mounted; inert while closed. */}
          <div
            inert={!bulkOpen}
            className={`grid ease-[var(--ease-smooth-out)] transition-[grid-template-rows] ${
              bulkOpen
                ? "grid-rows-[1fr] duration-[var(--duration-very-slow)]"
                : "grid-rows-[0fr] duration-[var(--duration-medium)]"
            }`}
          >
            <div className="min-h-0 overflow-hidden">
              <div
                className={`transition-[opacity,transform] ease-[var(--ease-smooth-out)] ${
                  bulkOpen
                    ? "translate-y-0 opacity-100 delay-100 duration-[var(--duration-very-slow)]"
                    : "-translate-y-3 opacity-0 duration-[var(--duration-quick)]"
                }`}
              >
                {/* Same card shape as a variant row below (border, rounding,
                    padding, header-plus-image-button, field grid), so this
                    reads as "a variant row you fill once", not a different
                    control -- the grey fill is the only thing marking it as
                    the template rather than a real one. */}
                <div className="border border-gray-900 rounded-xl p-3 mb-3 bg-gray-100 [&_.border-gray-400]:border-gray-900 [&_.border-gray-400]:border-[1.5px] [&_.text-gray-400]:text-gray-700 [&_.text-gray-500]:text-gray-800">
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <p className="text-sm font-medium text-gray-900">Apply to all</p>
                    <button
                      type="button"
                      onClick={() => setBulkImagePickerOpen(true)}
                      aria-label="Set image for every selected variant"
                      className="w-10 h-10 rounded-lg bg-white border border-gray-400 flex items-center justify-center overflow-hidden shrink-0 transition-transform duration-150 active:scale-90"
                    >
                      {bulkImages[0] ? (
                        <img src={bulkImages[0]} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <ImageIcon size={16} className="text-gray-700" />
                      )}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <PriceMiniButton
                      label="Price"
                      value={bulkPrice}
                      onOpen={() => {
                        setPriceFocus("price");
                        setBulkPriceOpen(true);
                      }}
                    />
                    <label className="flex flex-col gap-1">
                      <span className="text-xs text-gray-400">Inventory</span>
                      <button
                        type="button"
                        onClick={() => setBulkInventoryOpen(true)}
                        className="text-base border border-gray-400 rounded-lg px-2 py-2 text-left"
                      >
                        {hasBulkInventoryPick ? stockTotal(bulkInventory!) : "Not set"}
                      </button>
                    </label>
                    <PriceMiniButton
                      label="Cost price"
                      placeholder="Optional"
                      value={bulkCostPrice}
                      onOpen={() => {
                        setPriceFocus("cost");
                        setBulkPriceOpen(true);
                      }}
                    />
                    {weightFromOptions ? (
                      <LockedField label="Weight" value="From options" />
                    ) : (
                      <MiniField label="Weight (g)" value={bulkWeight} onChange={setBulkWeight} />
                    )}
                  </div>
                  {weightFromOptions && (
                    <p className="mt-2 text-xs text-gray-400">
                      Weight comes from your Weight/Volume option — each variant already carries its
                      own.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={applyToAll}
                    disabled={
                      !bulkPrice.trim() &&
                      !bulkCompareAtPrice.trim() &&
                      !bulkCostPrice.trim() &&
                      !(bulkWeight.trim() && !weightFromOptions) &&
                      bulkImages.length === 0 &&
                      !hasBulkInventoryPick
                    }
                    className="mt-3 w-full bg-black text-white h-12 text-[15px] font-semibold rounded-full disabled:bg-gray-200 disabled:text-gray-400"
                  >
                    Apply
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {selected.map((row) => (
              <div
                key={row.key}
                className="border border-gray-900 rounded-xl p-3 [&_.border-gray-400]:border-gray-900 [&_.border-gray-400]:border-[1.5px] [&_.text-gray-400]:text-gray-600"
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <p className="min-w-0 text-sm font-medium text-gray-900">
                    <VariantName options={row.options} />
                  </p>
                  <button
                    type="button"
                    onClick={() => setImagePickerKey(row.key)}
                    aria-label="Set variant image"
                    data-variant-photo-empty={!row.mainImageUrl}
                    // Restarts the blink on every tap of Add photos.
                    data-hint={photoHint}
                    className={`w-10 h-10 rounded-lg bg-white border border-gray-400 flex items-center justify-center overflow-hidden shrink-0 transition-transform duration-150 active:scale-90 ${
                      !row.mainImageUrl && photoHint ? "oak-photo-blink" : ""
                    }`}
                  >
                    {row.mainImageUrl ? (
                      <img src={row.mainImageUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <ImageIcon size={16} className="text-gray-600" />
                    )}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <PriceMiniButton
                    label="Price *"
                    value={row.price}
                    onOpen={() => {
                      setPriceFocus("price");
                      setPriceKey(row.key);
                    }}
                    error={showPriceErrors && !row.price.trim()}
                  />
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-gray-400">Inventory</span>
                    <button
                      type="button"
                      onClick={() => setInventoryKey(row.key)}
                      className="text-base border border-gray-400 rounded-lg px-2 py-2 text-left"
                    >
                      {stockTotal(row)}
                    </button>
                  </label>
                  <PriceMiniButton
                    label="Cost price"
                    placeholder="Optional"
                    value={row.costPrice}
                    onOpen={() => {
                      setPriceFocus("cost");
                      setPriceKey(row.key);
                    }}
                  />
                  {weightVolumeValueOf(row.options) ? (
                    <LockedField
                      label="Weight"
                      value={row.weightGrams != null ? `${row.weightGrams} g` : "—"}
                    />
                  ) : (
                    <label className="flex flex-col gap-1">
                      <span className="text-xs text-gray-400">Weight</span>
                      <button
                        type="button"
                        onClick={() => setWeightKey(row.key)}
                        className="text-base border border-gray-400 rounded-lg px-2 py-2 text-left"
                      >
                        {row.weightGrams != null ? `${row.weightGrams} g` : "—"}
                      </button>
                    </label>
                  )}
                </div>
              </div>
            ))}

            {selected.length === 0 && (
              <p className="text-sm text-gray-400 py-6 text-center">
                Select at least one combination above.
              </p>
            )}
          </div>
        </div>
      </div>

      {imagePickerKey && (
        <VariantImagePopover
          initialValue={rows.find((r) => r.key === imagePickerKey)?.mainImageUrl ?? ""}
          initialAdditional={rows.find((r) => r.key === imagePickerKey)?.additionalImageUrls ?? []}
          baseImages={baseImages}
          // setRows takes a functional updater, so this always reads whatever
          // the row's images actually are at the moment the upload resolves
          // -- not a stale snapshot from when the popover was still open.
          // Only touches the row if the preview is still there, i.e. Done
          // was actually tapped with it; a row where the seller cancelled
          // (or picked something else since) never had the preview url
          // written into it, so this becomes a no-op for that row.
          onUploadStarted={(id, previewUrl) => {
            onBackgroundUploadDone(id, (u) => {
              if (u.status !== "success" || !u.url) return;
              const url = u.url;
              setRows((prev) => prev.map((r) => swapImageInRow(r, previewUrl, url)));
            });
          }}
          onDone={(url, additional) => {
            updateRow(imagePickerKey, {
              mainImageUrl: url,
              additionalImageUrls: additional.length > 0 ? additional : null,
            });
            setImagePickerKey(null);
          }}
          onClose={() => setImagePickerKey(null)}
        />
      )}

      {bulkImagePickerOpen && (
        <VariantImagePopover
          title="Image for all variants"
          initialValue={bulkImages[0] ?? ""}
          initialAdditional={bulkImages.slice(1)}
          baseImages={baseImages}
          onUploadStarted={(id, previewUrl) => {
            onBackgroundUploadDone(id, (u) => {
              if (u.status !== "success" || !u.url) return;
              const url = u.url;
              // Two places this preview can still be waiting: bulkImages
              // itself (Apply to all hasn't been tapped yet) AND every row
              // it was already copied into (applyToAll clears bulkImages
              // the moment it runs, so patching only bulkImages would
              // silently strand every row that already got the preview
              // copied into it before the upload resolved).
              setBulkImages((prev) => prev.map((img) => (img === previewUrl ? url : img)));
              setRows((prev) => prev.map((r) => swapImageInRow(r, previewUrl, url)));
            });
          }}
          onDone={(url, additional) => {
            setBulkImages(url ? [url, ...additional] : []);
            setBulkImagePickerOpen(false);
          }}
          onClose={() => setBulkImagePickerOpen(false)}
        />
      )}

      {bulkInventoryOpen && (
        <InventorySheet
          productLabel="All selected variants"
          storeId={storeId}
          hideIdentifiers
          initial={{
            ...(bulkInventory ?? {
              continueSellingOutOfStock: false,
              locationQuantities: {},
              sku: "",
              barcodes: [],
            }),
            delivery,
          }}
          onCreateLocation={(current) => onCreateLocation({ kind: "bulk", pending: current })}
          initialLocationsPickerOpen={initialInventoryContext?.kind === "bulk"}
          onSave={({ delivery: nextDelivery, ...values }) => {
            if (nextDelivery) onChangeDelivery?.(nextDelivery);
            setBulkInventory(values);
            setBulkInventoryOpen(false);
          }}
          onCancel={() => setBulkInventoryOpen(false)}
        />
      )}

      {inventoryKey &&
        (() => {
          const row = rows.find((r) => r.key === inventoryKey);
          if (!row) return null;
          return (
            <InventorySheet
              productLabel={row.options.map((o) => o.value).join(" / ")}
              storeId={storeId}
              initial={{
                continueSellingOutOfStock: row.continueSellingOutOfStock,
                locationQuantities: row.locationQuantities,
                sku: row.sku,
                barcodes: row.barcodes ?? [],
                delivery,
              }}
              onCreateLocation={(current) =>
                onCreateLocation({ kind: "row", rowKey: row.key, pending: current })
              }
              initialLocationsPickerOpen={
                initialInventoryContext?.kind === "row" &&
                initialInventoryContext.rowKey === row.key
              }
              onSave={(values: InventoryValues) => {
                if (values.delivery) onChangeDelivery?.(values.delivery);
                updateRow(inventoryKey, {
                  continueSellingOutOfStock: values.continueSellingOutOfStock,
                  locationQuantities: values.locationQuantities,
                  sku: values.sku,
                  barcodes: values.barcodes,
                });
                setInventoryKey(null);
              }}
              onCancel={() => setInventoryKey(null)}
            />
          );
        })()}

      {weightKey &&
        (() => {
          const row = rows.find((r) => r.key === weightKey);
          if (!row) return null;
          return (
            <WeightSheet
              productLabel={row.options.map((o) => o.value).join(" / ")}
              initial={row.weightGrams ?? null}
              estimate={estimateWeightForRow(row)}
              onSave={(grams) => {
                updateRow(weightKey, { weightGrams: grams });
                setWeightKey(null);
              }}
              onClose={() => setWeightKey(null)}
            />
          );
        })()}

      {priceKey &&
        (() => {
          const row = rows.find((r) => r.key === priceKey);
          if (!row) return null;
          return (
            <PricingSheet
              price={row.price}
              compareAtPrice={row.compareAtPrice}
              costPrice={row.costPrice}
              onChangePrice={(v) => updateRow(priceKey, { price: v })}
              onChangeCompareAtPrice={(v) => updateRow(priceKey, { compareAtPrice: v })}
              onChangeCostPrice={(v) => updateRow(priceKey, { costPrice: v })}
              passFeesToBuyer={passFeesToBuyer}
              onChangePassFeesToBuyer={onChangePassFeesToBuyer}
              onClose={() => setPriceKey(null)}
              focusField={priceFocus}
              appliesToAllVariants
            />
          );
        })()}

      {bulkPriceOpen && (
        <PricingSheet
          price={bulkPrice}
          compareAtPrice={bulkCompareAtPrice}
          costPrice={bulkCostPrice}
          onChangePrice={setBulkPrice}
          onChangeCompareAtPrice={setBulkCompareAtPrice}
          onChangeCostPrice={setBulkCostPrice}
          passFeesToBuyer={passFeesToBuyer}
          onChangePassFeesToBuyer={onChangePassFeesToBuyer}
          onClose={() => setBulkPriceOpen(false)}
          focusField={priceFocus}
          appliesToAllVariants
        />
      )}
      <AlertDialog open={noImagesWarningOpen} onOpenChange={setNoImagesWarningOpen}>
        <AlertDialogContent className="max-w-[92vw] rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {missingImageCount === selected.length
                ? "None of your variants have a photo"
                : `${missingImageCount} variant${missingImageCount === 1 ? " has" : "s have"} no photo`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Buyers will see your product's cover photo instead, which may not match the variant
              they pick.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-2">
            <AlertDialogCancel
              onClick={() => setPhotoHint((n) => n + 1)}
              className="m-0 h-12 rounded-full border-0 bg-black text-[15px] font-semibold text-white hover:bg-black hover:text-white"
            >
              Add photos
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={onDone}
              className="h-10 rounded-full border border-gray-400 bg-white text-gray-900 shadow-none hover:bg-white"
            >
              Continue anyway
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </PageSheet>
  );
}

function VariantImagePopover({
  title = "Variant image",
  initialValue,
  initialAdditional,
  baseImages,
  onUploadStarted,
  onDone,
  onClose,
}: {
  title?: string;
  initialValue: string;
  initialAdditional: string[];
  // Photos already uploaded on the base product page — shown as a one-tap
  // pool here so a seller assigning a variant image doesn't have to
  // re-upload something that's already sitting on the product.
  baseImages: string[];
  // Fired the instant a file starts uploading (id + its object-URL preview),
  // so the CALLER -- which outlives this popover, whether the seller taps
  // Done before the upload finishes or closes the popover entirely -- can
  // independently track it and patch its own row/bulk state once it
  // resolves. This popover also does its own local swap below purely so its
  // own preview looks right while it's still open; the caller's tracking is
  // what actually makes the eventual save correct.
  onUploadStarted?: (id: string, previewUrl: string) => void;
  onDone: (url: string, additional: string[]) => void;
  onClose: () => void;
}) {
  const [images, setImages] = useState(
    initialValue ? [initialValue, ...initialAdditional] : initialAdditional,
  );
  const [sourceSheetOpen, setSourceSheetOpen] = useState(false);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const filePicker = useMultiFilePicker("image/*");
  const addButtonRef = useRef<HTMLButtonElement>(null);

  function openSourceSheet() {
    setAnchorRect(addButtonRef.current?.getBoundingClientRect() ?? null);
    setSourceSheetOpen(true);
  }

  function addUrls(urls: string[]) {
    if (urls.length === 0) return;
    setImages((prev) =>
      [...prev, ...urls.filter((u) => !prev.includes(u))].slice(0, MAX_VARIANT_PHOTOS),
    );
  }

  // Uploads run in the background (background-upload.ts) and survive this
  // popover closing -- tapping Done while a file is still uploading no
  // longer risks saving a blob: preview url onto the variant; see
  // onUploadStarted above for how the eventual real url still lands.
  function uploadFiles(files: File[]) {
    // Only as many as fit: a file past the cap is never uploaded at all.
    const room = Math.max(0, MAX_VARIANT_PHOTOS - images.length);
    for (const file of files.slice(0, room)) {
      const { id, previewUrl } = startBackgroundUpload(file, "product-image", "variant photo");
      addUrls([previewUrl]);
      onUploadStarted?.(id, previewUrl);
      onBackgroundUploadDone(id, (u) => {
        if (u.status !== "success" || !u.url) return;
        const url = u.url;
        setImages((prev) => prev.map((img) => (img === previewUrl ? url : img)));
      });
    }
  }

  async function handleSource(source: ImageSource) {
    setSourceSheetOpen(false);
    if (source === "drafts") {
      setDraftsOpen(true);
      return;
    }
    uploadFiles(await filePicker.pick());
  }

  function handlePicked(media: PickedMedia[]) {
    setDraftsOpen(false);
    addUrls(media.map((m) => m.url));
  }

  // Tapping a base-product photo adds it to this variant; tapping it again
  // (it's already in this variant's list) removes just that assignment — the
  // photo itself stays on the base product either way.
  function toggleBaseImage(url: string) {
    if (images.includes(url)) {
      setImages((prev) => prev.filter((u) => u !== url));
    } else {
      addUrls([url]);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center px-6 animate-in fade-in duration-200"
      onClick={onClose}
    >
      {/* Done sits below the card, outside it, so it's always in reach
          however far the card's photos scroll. */}
      <div
        className="w-full max-w-xs flex flex-col gap-3 animate-in fade-in zoom-in-95 duration-200 ease-out"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-white rounded-2xl p-4 max-h-[calc(85dvh-4rem)] overflow-y-auto overscroll-contain">
          {filePicker.node}
          <div className="flex items-center justify-between mb-3">
            <p className="text-sm font-semibold text-gray-900">{title}</p>
            <button type="button" onClick={onClose} className="p-1 -mr-1">
              <X size={18} className="text-gray-400" />
            </button>
          </div>

          {baseImages.length > 0 && (
            <p className="text-xs font-medium text-gray-500 mb-1.5">This image</p>
          )}

          <ImageGallery
            max={MAX_VARIANT_PHOTOS}
            images={images}
            onReorder={setImages}
            onRemove={(url) => setImages((prev) => prev.filter((u) => u !== url))}
            onAddTap={openSourceSheet}
            addButtonRef={addButtonRef}
          />

          {baseImages.length > 0 && (
            <div className="mt-4 pt-3 border-t border-gray-400">
              <p className="text-xs font-medium text-gray-500 mb-1.5">From your product photos</p>
              <div className="flex gap-2 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
                {baseImages.map((url) => {
                  const selected = images.includes(url);
                  return (
                    <button
                      key={url}
                      type="button"
                      onClick={() => toggleBaseImage(url)}
                      aria-label={selected ? "Remove from variant" : "Add to variant"}
                      className="relative w-12 h-12 shrink-0 rounded-lg bg-gray-100 overflow-hidden transition-transform duration-150 active:scale-90"
                    >
                      <img src={url} alt="" className="w-full h-full object-cover" />
                      <span
                        className={`absolute inset-0 bg-black/40 flex items-center justify-center transition-opacity duration-150 ${
                          selected ? "opacity-100" : "opacity-0"
                        }`}
                      >
                        <Check size={16} className="text-white" />
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-gray-400">Tap to select</p>
            </div>
          )}

          {sourceSheetOpen && (
            <ImageSourceSheet
              anchorRect={anchorRect}
              onSelect={handleSource}
              onClose={() => setSourceSheetOpen(false)}
            />
          )}
          {draftsOpen && (
            <DraftImagePickerSheet onSelect={handlePicked} onClose={() => setDraftsOpen(false)} />
          )}
        </div>
        <button
          type="button"
          onClick={() => onDone(images[0] ?? "", images.slice(1))}
          className="w-full bg-white text-gray-950 text-[15px] font-semibold rounded-full py-3.5 shadow-lg active:scale-[0.98] transition-transform duration-150"
        >
          Done
        </button>
      </div>
    </div>
  );
}

// Same shape as the Inventory/Weight mini-buttons -- tapping opens the real
// PricingSheet (price, compare-at, cost, fee/profit breakdown) instead of a
// bare text box, so a seller does the same price math per variant that
// they'd do for the whole product.
function PriceMiniButton({
  label,
  value,
  onOpen,
  error = false,
  placeholder = "—",
}: {
  label: string;
  value: string;
  onOpen: () => void;
  error?: boolean;
  /** Shown, greyed, while there's no value ("Optional" for cost price). */
  placeholder?: string;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className={`text-xs ${error ? "text-red-500" : "text-gray-500"}`}>{label}</span>
      <button
        type="button"
        onClick={onOpen}
        className={`text-base border rounded-lg px-2 py-2 text-left ${
          error ? "border-red-300" : "border-gray-400"
        }`}
      >
        {value.trim() ? (
          `₦${displayPriceWithCommas(value)}`
        ) : (
          <span className="text-gray-400">{placeholder}</span>
        )}
      </button>
    </label>
  );
}

/** Same footprint as MiniField, but read-only: a value the seller already
 *  decided somewhere upstream (today only Weight, owned by the Weight/Volume
 *  option axis). Deliberately not a disabled <input> — a greyed-out input
 *  still reads as "broken, should be typeable", where a plain filled box
 *  reads as "this is already answered". */
function LockedField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-gray-400">{label}</span>
      <div className="text-base border border-gray-400 bg-gray-50 text-gray-500 rounded-lg px-2 py-2 truncate">
        {value}
      </div>
    </div>
  );
}

function MiniField({
  label,
  value,
  onChange,
  type = "number",
  isPrice = false,
  error = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  /** Comma-grouped, decimal-aware price entry (same behavior as PricingSheet's
   *  PriceBox) instead of a bare type="number" input — commas typed or shown
   *  never reach `value` itself, so Number(row.price) downstream still works. */
  isPrice?: boolean;
  error?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className={`text-xs ${error ? "text-red-500" : "text-gray-500"}`}>{label}</span>
      <input
        type={isPrice ? "text" : type}
        inputMode={isPrice ? "decimal" : undefined}
        value={isPrice ? displayPriceWithCommas(value) : value}
        onChange={(e) => onChange(isPrice ? cleanPriceDigits(e.target.value) : e.target.value)}
        onBlur={isPrice ? () => value && onChange(padPriceOnBlur(value)) : undefined}
        className={`text-base border rounded-lg px-2 py-2 outline-none ${
          error ? "border-red-300" : "border-gray-400"
        }`}
      />
    </label>
  );
}

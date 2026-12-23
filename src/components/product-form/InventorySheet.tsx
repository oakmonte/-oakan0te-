import { useEffect, useRef, useState } from "react";
import { PageSheet } from "@/components/PageSheet";
import { X, ChevronLeft, ChevronRight, Check, Plus } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { IDENTIFIERS_ENABLED } from "@/lib/features";
import { NO_LOCATION } from "@/lib/stock-location";
import { Code128Barcode } from "./Code128Barcode";
import { BarcodesSheet } from "./BarcodesSheet";
import { BARCODE_TYPE_LABELS, type BarcodeEntry } from "@/lib/barcode-types";
import {
  DELIVERY_ZONES,
  deliveryFormProblem,
  feeKoboFromText,
  type DeliveryForm,
} from "@/lib/product-delivery";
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

export type InventoryValues = {
  continueSellingOutOfStock: boolean;
  // locationId -> quantity available there. A location only appears here
  // once it's been picked in "Edit locations" -- absence means not stocked
  // at that location, not zero-and-tracked.
  locationQuantities: Record<string, number>;
  // "Apply to all" bulk sheet only: true when locationQuantities is still
  // exactly the default pre-ticked locations, untouched. Apply then adds
  // them only to variants with no locations yet, instead of overwriting
  // every variant's real stock with zeros (VariantCombinationsSheet).
  defaultsOnly?: boolean;
  // Both per-SKU tracking identifiers, same as everything else in this
  // sheet -- live alongside stock rather than as their own top-level
  // sections, since they're all facets of "how this SKU is tracked."
  sku: string;
  // A SKU can carry more than one barcode (a custom one plus a
  // manufacturer's GTIN/UPC/EAN, say) -- edited in BarcodesSheet, not
  // typed directly here. See product_variant_barcodes.
  barcodes: BarcodeEntry[];
  // How the product reaches the buyer (product-delivery.ts). A product-level
  // setting shown in every inventory sheet of the product; a caller that
  // leaves it out gets no Delivery card.
  delivery?: DeliveryForm;
};

type StoreLocationOption = { id: string; name: string; courier_off: boolean };

/** Stock held with no pickup location -- a row like any location's, so a
 *  seller who skipped locations can still count what they have. */
const NO_LOCATION_OPTION: StoreLocationOption = {
  id: NO_LOCATION,
  name: "No location added",
  courier_off: false,
};

/** How many of a store's locations start ticked on a fresh Inventory sheet. */
const DEFAULT_TICKED_LOCATIONS = 3;

/** Per-SKU inventory editor -- one product_variants row's worth of stock
 *  (a "regular" product has exactly one implicit variant, so this same sheet
 *  covers both the base product page and each row in the variant matrix).
 *  Purely a local-state editor: it never writes to Supabase itself, mirroring
 *  every other field in this form -- the page-level Save is what persists
 *  everything at once. Locations themselves can only be created or edited
 *  from the store's Pickup locations screen (or the "Add pickup location"
 *  side-trip below); "Edit locations" here is otherwise selection-only. */
// Each section of the page is its own outlined, rounded card on a soft ground,
// instead of bare content split by grey bars.
const CARD = "rounded-2xl border border-gray-400 bg-white p-4";

export function InventorySheet({
  productLabel,
  storeId,
  initial,
  onSave,
  onCancel,
  onCreateLocation,
  initialLocationsPickerOpen,
  hideIdentifiers,
}: {
  productLabel?: string;
  storeId: string;
  initial: InventoryValues;
  onSave: (values: InventoryValues) => void;
  /** X and the back gesture: close without applying anything changed here.
   *  Only Save applies. */
  onCancel: () => void;
  // Side-trips to /store/locations/new -- see store.locations_.new.tsx.
  // Takes the sheet's CURRENT in-progress values (not yet committed via
  // Save) so the caller can fold them into what it stashes before
  // navigating away -- otherwise whatever's been toggled/checked in this
  // still-open sheet is silently lost the moment "+" is tapped.
  onCreateLocation: (current: InventoryValues) => void;
  // Set when this sheet is reopening right after the seller created a new
  // pickup location from within "Edit locations" -- that's exactly where
  // they were, so land back there instead of on this sheet's own base view.
  initialLocationsPickerOpen?: boolean;
  // Set when this sheet is being used as the "apply to all" bulk editor
  // (see VariantCombinationsSheet) -- SKU and barcodes must stay unique per
  // variant, so there's nothing sensible to show or bulk-apply here.
  hideIdentifiers?: boolean;
}) {
  const [continueSellingOutOfStock, setContinueSellingOutOfStock] = useState(
    initial.continueSellingOutOfStock,
  );
  const [locationQuantities, setLocationQuantities] = useState<Record<string, number>>(
    initial.locationQuantities,
  );
  // The default pick this sheet seeded (or was reopened with, still
  // untouched) -- see InventoryValues.defaultsOnly.
  const seededRef = useRef<Record<string, number> | null>(
    initial.defaultsOnly ? initial.locationQuantities : null,
  );
  const [delivery, setDelivery] = useState<DeliveryForm | undefined>(initial.delivery);
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [sku, setSku] = useState(initial.sku);
  const [barcodes, setBarcodes] = useState<BarcodeEntry[]>(initial.barcodes);
  const [barcodesSheetOpen, setBarcodesSheetOpen] = useState(false);
  const [locations, setLocations] = useState<StoreLocationOption[] | null>(null);
  const [locationsPickerOpen, setLocationsPickerOpen] = useState(
    () => !!initialLocationsPickerOpen,
  );
  // The pick "Edit locations" opened on: its back arrow puts this back, its
  // Save keeps the new pick.
  const pickerSnapshot = useRef<Record<string, number>>(initial.locationQuantities);
  // Gates the actual save behind a confirm when the seller's about to save
  // something that can't actually fulfil an order yet -- null means neither
  // condition tripped, save runs immediately.
  const [guardDialog, setGuardDialog] = useState<"no-locations" | "zero-stock" | null>(null);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from("store_locations")
      .select("id, name, courier_off")
      .eq("store_id", storeId)
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error("InventorySheet: failed to load locations", error);
          setLocations([]);
          return;
        }
        const loaded = data ?? [];
        setLocations(loaded);
        // Start with the store's first few locations already ticked at 0, so
        // a seller isn't sent through "Edit locations" on every product just
        // to stock the place they already have. Only when nothing is chosen
        // yet; a product that already has stock rows keeps exactly those.
        // The "apply to all" bulk sheet seeds them too, but reports an
        // untouched seed as defaultsOnly, so merely opening and closing it
        // can't overwrite every variant's real stock with zeros.
        // No locations at all (setup's "Skip"): start on the "No location
        // added" row instead, so stock can be counted straight away.
        setLocationQuantities((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          const seed =
            loaded.length === 0
              ? { [NO_LOCATION]: 0 }
              : Object.fromEntries(loaded.slice(0, DEFAULT_TICKED_LOCATIONS).map((l) => [l.id, 0]));
          seededRef.current = seed;
          return seed;
        });
      });
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  const selectedLocations = (locations ?? []).filter((l) => l.id in locationQuantities);
  // What the Quantity card lists: real locations first, "No location added"
  // last, matching the picker's order.
  const stockRows =
    NO_LOCATION in locationQuantities
      ? [...selectedLocations, NO_LOCATION_OPTION]
      : selectedLocations;
  const total = Object.values(locationQuantities).reduce((sum, n) => sum + n, 0);

  function setQuantity(locationId: string, qty: number) {
    setLocationQuantities((prev) => ({ ...prev, [locationId]: Math.max(0, qty) }));
  }

  function openLocationsPicker() {
    pickerSnapshot.current = locationQuantities;
    setLocationsPickerOpen(true);
  }

  function cancelLocationsPicker() {
    setLocationQuantities(pickerSnapshot.current);
    setLocationsPickerOpen(false);
  }

  function toggleLocation(locationId: string) {
    setLocationQuantities((prev) => {
      if (locationId in prev) {
        const next = { ...prev };
        delete next[locationId];
        return next;
      }
      return { ...prev, [locationId]: 0 };
    });
  }

  function values(): InventoryValues {
    const seed = seededRef.current;
    const untouched =
      !!seed &&
      Object.keys(seed).length === Object.keys(locationQuantities).length &&
      Object.entries(seed).every(([id, q]) => locationQuantities[id] === q);
    return {
      continueSellingOutOfStock,
      locationQuantities,
      sku,
      barcodes,
      defaultsOnly: hideIdentifiers && untouched,
      ...(delivery ? { delivery } : {}),
    };
  }

  function handleSave() {
    const deliveryProblem = delivery ? deliveryFormProblem(delivery) : null;
    if (deliveryProblem) {
      setDeliveryError(deliveryProblem);
      return;
    }
    // Only when there is nowhere at all to count stock. Stock on "No location
    // added" is a choice the seller made; no warning for it.
    if (stockRows.length === 0) {
      setGuardDialog("no-locations");
      return;
    }
    if (total === 0) {
      setGuardDialog("zero-stock");
      return;
    }
    onSave(values());
  }

  function confirmSaveAnyway() {
    setGuardDialog(null);
    onSave(values());
  }

  return (
    <PageSheet
      onClose={onCancel}
      className="sheet-column bg-white flex flex-col animate-in fade-in slide-in-from-bottom-6 duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)]"
    >
      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-gray-400 px-4 pt-4 pb-3 flex flex-col items-center shrink-0 relative">
        <button
          // Discards (Diadem, 2026-12-08: X is not Save). Everything changed
          // in this sheet, its Barcodes and Edit locations included, applies
          // only on Save. Nothing here writes to the DB either way: Save only
          // updates the form's in-memory draft, like every other field.
          onClick={onCancel}
          aria-label="Close without saving"
          type="button"
          className="absolute left-4 top-4 p-1.5 rounded-full bg-gray-100 transition-transform duration-150 active:scale-90"
        >
          <X size={16} className="text-gray-600" />
        </button>
        <span className="font-semibold text-[16px] text-gray-900">Inventory details</span>
        {productLabel && <span className="text-xs text-gray-400 mt-0.5">{productLabel}</span>}
      </div>

      <div className="flex-1 overflow-y-auto bg-gray-50 px-4 py-5 flex flex-col gap-4 [&>*]:shrink-0">
        <div className={CARD + " flex items-center justify-between gap-4"}>
          <span className="text-[15px] font-medium text-gray-900">
            Continue selling when out of stock
          </span>
          <Switch
            size="lg"
            className="data-[state=unchecked]:bg-gray-300 ring-1 ring-gray-400"
            checked={continueSellingOutOfStock}
            onCheckedChange={setContinueSellingOutOfStock}
          />
        </div>

        {delivery && (
          <DeliveryCard
            value={delivery}
            couriersOff={!!locations?.length && locations.every((l) => l.courier_off)}
            error={deliveryError}
            onChange={(next) => {
              setDelivery(next);
              setDeliveryError(null);
            }}
          />
        )}

        {/* Parked: IDENTIFIERS_ENABLED in lib/features.ts. */}
        {IDENTIFIERS_ENABLED && !hideIdentifiers && (
          <>
            <div className={CARD}>
              <span className="flex items-baseline gap-1.5">
                <span className="text-[15px] font-semibold text-gray-900">Identifiers</span>
                <span className="text-xs text-gray-400 font-normal">Optional</span>
              </span>
              <div className="mt-4 flex flex-col gap-4">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-medium text-gray-600">SKU</span>
                  <input
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder="Optional"
                    className="h-12 text-base bg-white border border-gray-400 rounded-xl px-3.5 outline-none transition-colors duration-150 focus:border-gray-500"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setBarcodesSheetOpen(true)}
                  className="flex flex-col gap-1.5 text-left transition-transform duration-150 active:scale-[0.99]"
                >
                  <span className="text-[13px] font-medium text-gray-600">Barcode</span>
                  <span className="flex h-12 items-center justify-between bg-white border border-gray-400 rounded-xl px-3.5">
                    <span
                      className={`text-base truncate ${barcodes.length > 0 ? "text-gray-900" : "text-gray-400"}`}
                    >
                      {barcodes.length === 0
                        ? "Add"
                        : barcodes.length === 1
                          ? barcodes[0].value
                          : `${barcodes.length} barcodes`}
                    </span>
                    <ChevronRight size={16} className="text-gray-400 shrink-0" />
                  </span>
                </button>
              </div>
              {/* Every barcode gets its own scannable preview, labelled with its
                  kind, not just the first -- the field above says "3 barcodes". */}
              {barcodes
                .filter((b) => b.value.trim())
                .map((b, i) => (
                  <div
                    key={`${i}-${b.value}`}
                    className="mt-3 animate-in fade-in slide-in-from-top-1 duration-200"
                  >
                    <span className="mb-1 block text-xs font-medium text-gray-500">
                      {BARCODE_TYPE_LABELS[b.type]}
                    </span>
                    <Code128Barcode value={b.value.trim()} />
                  </div>
                ))}
            </div>
          </>
        )}

        <div className={CARD}>
          <div className="flex items-center justify-between mb-1">
            <span className="text-[15px] font-semibold text-gray-900">Quantity</span>
            <button
              type="button"
              onClick={openLocationsPicker}
              className="text-xs font-medium text-gray-700 border border-gray-400 rounded-full px-3.5 py-2 transition-transform duration-150 active:scale-95"
            >
              Edit locations
            </button>
          </div>
          <p className="text-xs text-gray-500 mb-4">
            {total} available · {selectedLocations.length} location
            {selectedLocations.length === 1 ? "" : "s"}
          </p>

          {stockRows.length === 0 ? (
            <p className="text-sm text-gray-400 py-4">
              No locations picked yet — tap "Edit locations" to choose where this is stocked.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs text-gray-500">Locations</span>
                <span className="text-xs text-gray-500">Available</span>
              </div>
              {stockRows.map((loc) => (
                <div
                  key={loc.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-gray-400 bg-white px-3.5 py-3 animate-in fade-in slide-in-from-top-1 duration-200"
                >
                  <span
                    className={`text-[15px] ${loc.id === NO_LOCATION ? "text-gray-500" : "text-gray-900"}`}
                  >
                    {loc.name}
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setQuantity(loc.id, (locationQuantities[loc.id] ?? 0) - 1)}
                      className="w-8 h-8 rounded-full bg-gray-100 border border-gray-400 flex items-center justify-center text-gray-600 transition-transform duration-150 active:scale-90"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={locationQuantities[loc.id] ?? 0}
                      onChange={(e) =>
                        setQuantity(loc.id, e.target.value === "" ? 0 : Number(e.target.value))
                      }
                      onFocus={(e) => e.target.select()}
                      aria-label={`${loc.name} quantity`}
                      className="w-12 text-center text-[15px] font-medium bg-gray-100 border border-gray-400 rounded-full py-1 outline-none transition-shadow duration-150 focus:ring-1 focus:ring-gray-400 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <button
                      type="button"
                      onClick={() => setQuantity(loc.id, (locationQuantities[loc.id] ?? 0) + 1)}
                      className="w-8 h-8 rounded-full bg-gray-100 border border-gray-400 flex items-center justify-center text-gray-600 transition-transform duration-150 active:scale-90"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {locationsPickerOpen && (
        <InventoryLocationsPicker
          locations={locations ?? []}
          selectedIds={new Set(Object.keys(locationQuantities))}
          onToggle={toggleLocation}
          onClose={() => setLocationsPickerOpen(false)}
          onCancel={cancelLocationsPicker}
          onCreateLocation={() =>
            onCreateLocation({ continueSellingOutOfStock, locationQuantities, sku, barcodes })
          }
        />
      )}

      {barcodesSheetOpen && (
        <BarcodesSheet
          productLabel={productLabel}
          initial={barcodes}
          onSave={(next) => {
            setBarcodes(next);
            setBarcodesSheetOpen(false);
          }}
          onCancel={() => setBarcodesSheetOpen(false)}
        />
      )}

      <div className="sticky bottom-0 z-20 px-4 pt-3 oak-safe-bottom border-t border-gray-400 bg-white shrink-0">
        <button
          type="button"
          onClick={handleSave}
          className="w-full bg-black text-white text-sm font-medium rounded-full py-3.5 transition-transform duration-150 active:scale-[0.98]"
        >
          Save
        </button>
      </div>

      <AlertDialog
        open={guardDialog !== null}
        onOpenChange={(open) => !open && setGuardDialog(null)}
      >
        <AlertDialogContent className="max-w-[92vw] rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {guardDialog === "no-locations"
                ? "You can't make sales without adding a store or warehouse location"
                : "You're saving this with 0 in stock — are you sure?"}
            </AlertDialogTitle>
            {guardDialog === "no-locations" && (
              <AlertDialogDescription>
                We won't know where the rider should pick the product from.
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-full">Go back</AlertDialogCancel>
            <AlertDialogAction onClick={confirmSaveAnyway} className="bg-black rounded-full">
              Continue anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageSheet>
  );
}

// Picking an *existing* location only -- creating one happens on its own
// route (see the empty-state CTA and header "+" below), mirroring
// CollectionsSheet's pattern for the same reason.
function InventoryLocationsPicker({
  locations,
  selectedIds,
  onToggle,
  onClose,
  onCancel,
  onCreateLocation,
}: {
  locations: StoreLocationOption[];
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  /** Save: keeps the pick. */
  onClose: () => void;
  /** Back arrow, back gesture: puts the pick back as it was. */
  onCancel: () => void;
  onCreateLocation: () => void;
}) {
  return (
    <PageSheet
      onClose={onCancel}
      className="sheet-column bg-white flex flex-col animate-in fade-in slide-in-from-bottom-6 duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)]"
    >
      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-gray-400 px-4 h-14 flex items-center justify-between shrink-0">
        <button
          onClick={onCancel}
          aria-label="Back without saving"
          className="p-1 -ml-1 transition-transform duration-150 active:scale-90"
          type="button"
        >
          <ChevronLeft size={22} />
        </button>
        <span className="font-semibold text-[15px] absolute left-1/2 -translate-x-1/2">
          Edit locations
        </span>
        <button
          onClick={onCreateLocation}
          type="button"
          aria-label="Add pickup location"
          className="p-1 -mr-1 transition-transform duration-150 active:scale-90"
        >
          <Plus size={20} className="text-gray-900" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto pb-8">
        {locations.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-8 py-12 text-center">
            <p className="text-[15px] text-gray-400">No pickup locations yet</p>
            <button
              type="button"
              onClick={onCreateLocation}
              className="bg-black text-white text-sm font-medium rounded-full px-5 py-2.5 transition-transform duration-150 active:scale-[0.97]"
            >
              Add pickup location
            </button>
          </div>
        ) : (
          locations.map((loc) => {
            const checked = selectedIds.has(loc.id);
            return (
              <button
                key={loc.id}
                type="button"
                onClick={() => onToggle(loc.id)}
                className="w-full flex items-center gap-3 px-4 py-3.5 border-b border-gray-400 text-left transition-colors duration-150 active:bg-gray-50"
              >
                <span
                  className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors duration-150 ${
                    checked ? "bg-black border-black" : "border-gray-400 bg-white"
                  }`}
                >
                  {checked && <Check size={13} className="text-white oak-motion-pop" />}
                </span>
                <span className="text-[15px] text-gray-900">{loc.name}</span>
              </button>
            );
          })
        )}
        {/* Always offered, under any real locations: stock the seller holds
            but hasn't tied to a pickup location yet. */}
        <button
          type="button"
          onClick={() => onToggle(NO_LOCATION)}
          className="w-full flex items-center gap-3 px-4 py-3.5 border-b border-gray-400 text-left transition-colors duration-150 active:bg-gray-50"
        >
          <span
            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors duration-150 ${
              selectedIds.has(NO_LOCATION) ? "bg-black border-black" : "border-gray-400 bg-white"
            }`}
          >
            {selectedIds.has(NO_LOCATION) && (
              <Check size={13} className="text-white oak-motion-pop" />
            )}
          </span>
          <span className="text-[15px] text-gray-500">No location added</span>
        </button>
      </div>

      <div className="sticky bottom-0 z-20 px-4 pt-3 oak-safe-bottom border-t border-gray-400 bg-white shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="w-full bg-black text-white text-sm font-medium rounded-full py-3.5 transition-transform duration-150 active:scale-[0.98]"
        >
          Save
        </button>
      </div>
    </PageSheet>
  );
}

/** Automatic delivery (couriers priced at checkout) or the seller's own, at
 *  the fees they set here. See product-delivery.ts. */
function DeliveryCard({
  value,
  couriersOff,
  error,
  onChange,
}: {
  value: DeliveryForm;
  /** Couriers can't find the store: "automatic" is the store's own prices. */
  couriersOff: boolean;
  error: string | null;
  onChange: (next: DeliveryForm) => void;
}) {
  const self = value.mode === "self";
  return (
    <div className={CARD}>
      <span className="text-[15px] font-semibold text-gray-900">Delivery</span>
      <div className="mt-3 grid grid-cols-2 gap-1 rounded-full bg-gray-100 p-1 ring-1 ring-gray-300">
        {(
          [
            ["automatic", couriersOff ? "Store prices" : "Automatic delivery"],
            ["self", couriersOff ? "Its own prices" : "Deliver it myself"],
          ] as const
        ).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            aria-pressed={value.mode === mode}
            onClick={() => onChange({ ...value, mode })}
            className={`h-10 rounded-full text-[14px] font-semibold transition-colors duration-150 ${
              value.mode === mode ? "bg-gray-900 text-white" : "text-gray-600"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mt-2.5 text-[13px] leading-snug text-gray-500">
        {self
          ? "You take it to the buyer. They pay the fee below for where they are; leave one blank if you don't deliver that far."
          : couriersOff
            ? "Couriers can't find your pickup location, so you deliver this yourself, at the prices set on that location."
            : "Buyers pick a courier at checkout and pay its price. You book it from the order."}
      </p>
      {self && (
        <div className="mt-3 flex flex-col gap-3 animate-in fade-in slide-in-from-top-1 duration-200">
          {DELIVERY_ZONES.map((zone) => {
            const text = value[zone.key];
            const bad = Number.isNaN(feeKoboFromText(text));
            return (
              <label key={zone.key} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 flex-col">
                  <span className="text-[14.5px] font-medium text-gray-900">{zone.label}</span>
                  <span className="text-[12px] text-gray-500">{zone.hint}</span>
                </span>
                <span
                  className={`flex h-12 w-[132px] shrink-0 items-center gap-1 rounded-xl border bg-white px-3 ${
                    bad ? "border-red-500" : "border-gray-400 focus-within:border-gray-500"
                  }`}
                >
                  <span className="text-[15px] text-gray-500">₦</span>
                  <input
                    inputMode="decimal"
                    value={text}
                    onChange={(e) => onChange({ ...value, [zone.key]: e.target.value })}
                    placeholder="Not offered"
                    aria-label={`${zone.label} delivery fee`}
                    className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-[13px] placeholder:text-gray-400"
                  />
                </span>
              </label>
            );
          })}
        </div>
      )}
      {error && <p className="mt-2 text-[13px] text-red-600">{error}</p>}
    </div>
  );
}

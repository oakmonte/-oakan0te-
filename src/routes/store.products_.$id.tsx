import { StatusToggle } from "@/components/product-form/StatusPicker";
import {
  DEFAULT_DELIVERY,
  DELIVERY_COLUMNS,
  deliveryFormFrom,
  type DeliveryForm,
  type DeliveryRow,
} from "@/lib/product-delivery";
import { fromLocationId } from "@/lib/stock-location";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { NECESSITIES_ENABLED, TAGS_ENABLED } from "@/lib/product-form-flags";
import { sellerEntryFromCharged } from "@/lib/pricing-fees";
import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Tag,
  Hash,
  ListChecks,
  MoreHorizontal,
} from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { DiscardChangesDialog } from "@/components/product-form/DiscardChangesDialog";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { startProductSave, whenProductSaveSettled } from "@/lib/product-save";
import { rememberFeesChoice } from "@/lib/fees-default";
import { hasPendingUploads } from "@/lib/background-upload";
import { CategoryNode, categoryPathFromProductType, productTypeForPath } from "@/lib/categories";
import { StubRow } from "@/components/product-form/ui";
import { MediaSection } from "@/components/product-form/MediaSection";
import { DetailsSection } from "@/components/product-form/DetailsSection";
import { DescriptionSheet } from "@/components/product-form/DescriptionSheet";
import { CollectionsSheet } from "@/components/product-form/CollectionsSheet";
import { LinkContentSheet } from "@/components/product-form/LinkContentSheet";
import { TagsSheet } from "@/components/product-form/TagsSheet";
import { NecessitiesSheet } from "@/components/product-form/NecessitiesSheet";
import { NecessitiesWarningDialog } from "@/components/product-form/NecessitiesWarningDialog";
import { useHasOwnContent } from "@/lib/own-content";
import { DraftWarningDialog } from "@/components/product-form/DraftWarningDialog";
import {
  allNecessitiesFilled,
  normalizeOptionName,
  carryColorsAcrossKinds,
} from "@/lib/necessities";
import { PricingSheet } from "@/components/product-form/PricingSheet";
import { InventorySection } from "@/components/product-form/InventorySection";
import { DeliveryWeightRow } from "@/components/product-form/DeliveryWeightRow";
import { InventorySheet, type InventoryValues } from "@/components/product-form/InventorySheet";
import { CategoryPicker } from "@/components/product-form/CategoryPicker";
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
import { ProductTypeSwitchSheet } from "@/components/product-form/ProductTypeSwitchSheet";
import { ProductActionsSheet } from "@/components/product-form/ProductActionsSheet";
import {
  VariantMatrixBuilder,
  VariantOption,
  VariantOptionValue,
  VariantRow,
} from "@/components/product-form/VariantMatrixBuilder";
import { stockTotal } from "@/components/product-form/variant-stock";
import { cartesian, buildKey } from "@/components/product-form/variant-combinations";
import { ManualSize, SizeMeasurements, getSizeChartForCategory } from "@/lib/size-chart-config";
import { toBarcodeType, type BarcodeEntry } from "@/lib/barcode-types";
import { estimateWeight, type WeightEstimate } from "@/lib/weight-estimate";
import { preloadGuideImage } from "@/components/product-form/size-chart/guide-images";
import {
  stashProductDraft,
  takeProductDraft,
  takePendingNewCollectionId,
  takePendingNewLocationId,
  takePendingVariantInventoryContext,
  setPendingVariantInventoryContext,
  type VariantInventoryContext,
  readAutosavedDraft,
  writeAutosavedDraft,
  clearAutosavedDraft,
} from "@/lib/product-draft-handoff";
import { useActiveStoreId } from "@/hooks/use-own-store";
import { useStoreHeader } from "@/hooks/use-store-header";
import { Spinner } from "@/components/spinner";
import { DesktopPanel } from "@/components/store/DesktopPanel";

export const Route = createFileRoute("/store/products_/$id")({
  // See store.products_.new.tsx: carried so a save returns to the checklist's list.
  validateSearch: (search: Record<string, unknown>): { checklist?: boolean } => ({
    checklist: search.checklist === true || search.checklist === "true" ? true : undefined,
  }),
  component: EditProduct,
});

type ProductKind = "regular" | "variant";

type LoadedProduct = {
  id: string;
  title: string | null;
  description_short: string | null;
  product_type: string | null;
  status: string;
  manual_size_value: string | null;
  manual_size_system: string | null;
  pass_fees_to_buyer: boolean;
  product_variants: {
    id: string;
    sku: string | null;
    price: number | null;
    compare_at_price: number | null;
    cost_price: number | null;
    stock_qty: number | null;
    material: string | null;
    colors: string[] | null;
    main_image_url: string | null;
    material_feel: string | null;
    weight_grams: number | null;
    additional_image_urls: string[] | null;
    continue_selling_out_of_stock: boolean;
    // The flat columns an importer writes instead of real product_options/
    // product_variant_options links (see canonical-product-schema) -- a
    // legacy Bumpa import in particular writes several product_variants rows
    // this way with zero product_options rows at all, which without reading
    // these here would look identical to a true single-variant "regular"
    // product to the existing-variants baseline below.
    option1_value: string | null;
    option2_value: string | null;
    option3_value: string | null;
    product_variant_options: { variant_id: string; option_id: string; value_id: string }[];
    product_variant_stock: { location_id: string | null; quantity: number }[];
    product_variant_barcodes: { type: string; value: string; position: number }[];
    // Deprecated (see product_variant_barcodes above) but still fetched: an
    // importer (CSV/Bumpa) writes only this column, never the new table, so
    // without reading it here an imported product's barcode would silently
    // vanish the moment a seller opens and saves it — the load below falls
    // back to this whenever product_variant_barcodes comes back empty.
    barcode: string | null;
  }[];
  product_options: {
    id: string;
    name: string;
    position: number;
    product_option_values: { id: string; value: string; position: number }[];
  }[];
  product_collections: { collection_id: string }[];
  product_tags: { tag_id: string }[];
  post_product_tags: { post_id: string }[];
  product_size_measurements: { size_value: string; measurement_key: string; value_cm: number }[];
};

function EditProduct() {
  const navigate = useNavigate();
  const { id: productId } = Route.useParams();
  const { checklist } = Route.useSearch();
  const { storeId, loading: storeLoading } = useActiveStoreId();
  const { setRightAction } = useStoreHeader();

  // Two sources of "come back to where I was," checked in order: a draft
  // stashed just before a side-trip to create a collection/location (see
  // handleCreateCollection below) always wins since it's the most recent
  // state; only trusted when it actually names this product, so a draft left
  // over from somewhere else can't silently overwrite an unrelated product's
  // form. Otherwise fall back to the autosaved draft from localStorage,
  // which is what survives an actual page refresh — either way, having one
  // means there's nothing to fetch, the draft IS the current form state.
  const [handoffDraft] = useState(() => {
    const draft = takeProductDraft();
    return draft && draft.productId === productId ? draft : null;
  });
  const [restoredFromAutosave] = useState(() => !handoffDraft && !!readAutosavedDraft(productId));
  const [initialDraft] = useState(() => handoffDraft ?? readAutosavedDraft(productId));
  const [initialNewCollectionId] = useState(() => takePendingNewCollectionId());
  // Consumed once here (not inside the regularLocationQuantities initializer
  // below) so the same id can also decide whether to reopen the Inventory
  // sheet on return -- a seller who just created a location came here
  // specifically to enter its stock count, not to land back on the
  // collapsed product form. Both takePending* calls below always run (so a
  // stale pending value can't leak into a THIRD, unrelated navigation), but
  // the value itself is only trusted when handoffDraft actually matched this
  // product -- otherwise an abandoned location side-trip started while
  // editing product A could pre-seed a location, or pop a wizard sheet open,
  // on an unrelated product B opened later.
  const [initialNewLocationId] = useState(() => {
    const id = takePendingNewLocationId();
    return handoffDraft ? id : null;
  });
  // Which variant-wizard Inventory sheet (a specific row, or the bulk "Apply
  // to all" one) sent the seller off to create this location, if any -- see
  // VariantInventoryContext. Only ever set on the variant path; stays null
  // for a regular product's own Inventory sheet. Has a real setter (not the
  // usual bare useState) so it can be cleared once the wizard has consumed
  // it -- otherwise VariantCombinationsSheet re-reads this same non-null
  // value every time it remounts later in this same page session (leaving
  // the Variants step and re-entering it, say) and keeps popping its
  // Inventory sheet back open forever. Cleared via VariantMatrixBuilder's
  // own onInventoryContextConsumed callback (fired from ITS mount effect),
  // not a plain effect here -- VariantMatrixBuilder only renders once
  // storeId resolves (see useActiveStoreId, an async effect of its own), so
  // a `useEffect(..., [])` at this level would fire on THIS component's
  // first commit, well before that child -- and the grandchild that
  // actually reads this value -- ever mounts, clearing it before anything
  // downstream had a chance to see it.
  const [initialVariantInventoryContext, setInitialVariantInventoryContext] = useState(() => {
    const context = takePendingVariantInventoryContext();
    return handoffDraft ? context : null;
  });

  const [loading, setLoading] = useState(initialDraft === null);
  const [notFound, setNotFound] = useState(false);

  // Snapshot of whatever variants actually exist in the database right now —
  // NOT the same thing as `rows` below, which is this form's current draft
  // and can drift from the database the moment a seller unchecks a
  // combination or removes an option. product-save.ts's runUpdate deletes
  // and rebuilds every variant from `rows` on every save (see its own
  // comment for why it doesn't diff by id instead), so this is the baseline
  // handleSave compares against right before that happens, to warn before a
  // routine "fix the title" save silently takes a real variant's stock/
  // price/images down with it. Captured on load regardless of whether a
  // restored draft skips using that same fetch to populate the form (see
  // the load effect) — the baseline has to reflect the database, not
  // whatever the draft says.
  const existingVariantsRef = useRef<{ key: string; label: string; stock: number }[]>([]);
  // "pending" until the baseline fetch settles one way or another --
  // WITHOUT this, a draft-restored form (which paints instantly, before
  // that fetch can possibly have resolved) would let Save through on an
  // empty, not-yet-populated baseline during exactly the window a seller
  // who just unchecked a variant is most likely to hit Save in. "failed"
  // means the fetch itself came back empty/errored while a draft was still
  // trusted to show the form -- treated as "can't vouch for this", not as
  // "nothing to warn about".
  const [baselineState, setBaselineState] = useState<"pending" | "ready" | "failed">("pending");
  const [variantLossWarning, setVariantLossWarning] = useState<
    "unknown" | { key: string; label: string; stock: number }[] | null
  >(null);

  const [kind, setKind] = useState<ProductKind>(initialDraft?.kind ?? "variant");
  const [status, setStatus] = useState<"draft" | "active">(initialDraft?.status ?? "draft");
  const [draftWarningOpen, setDraftWarningOpen] = useState(false);
  const [mainImageUrl, setMainImageUrl] = useState(initialDraft?.mainImageUrl ?? "");
  const [title, setTitle] = useState(initialDraft?.title ?? "");
  const [descriptionShort, setDescriptionShort] = useState(initialDraft?.descriptionShort ?? "");
  const [priceSheetOpen, setPriceSheetOpen] = useState(false);
  const [categoryPath, setCategoryPath] = useState<CategoryNode[]>(
    initialDraft?.categoryPath ?? [],
  );

  // Reused both to kick off the guide-image preload below and to pick which
  // weight-estimate formula applies (see weight-estimate.ts) — stable across
  // renders for the same category since CHARTS_BY_CATEGORY always returns
  // the same object reference.
  const chart = getSizeChartForCategory(categoryPath);

  useEffect(() => {
    if (chart) preloadGuideImage(chart.guide);
  }, [chart]);

  // Regular-mode state
  const [price, setPrice] = useState(initialDraft?.price ?? "");
  // Product-level pricing policy: when true the price fields above mean "what
  // I want to receive" and product-save grosses them up before writing.
  const [passFeesToBuyer, setPassFeesToBuyer] = useState(initialDraft?.passFeesToBuyer ?? false);
  /** As the product was saved, to tell when the seller has changed it. */
  const savedFees = useRef<boolean | null>(null);
  const [compareAtPrice, setCompareAtPrice] = useState(initialDraft?.compareAtPrice ?? "");
  const [costPrice, setCostPrice] = useState(initialDraft?.costPrice ?? "");
  const [material, setMaterial] = useState(initialDraft?.material ?? "");
  const [regularContinueSellingOutOfStock, setRegularContinueSellingOutOfStock] = useState(
    initialDraft?.regularContinueSellingOutOfStock ?? false,
  );
  const [regularLocationQuantities, setRegularLocationQuantities] = useState<
    Record<string, number>
  >(() => {
    const base = initialDraft?.regularLocationQuantities ?? {};
    return initialNewLocationId && !(initialNewLocationId in base)
      ? { ...base, [initialNewLocationId]: 0 }
      : base;
  });
  // Gated on kind === "regular" -- a variant row's own Inventory sheet
  // shares this same location-creation side-trip, but has no top-level
  // sheet of its own to reopen into; without this check, returning from
  // creating a location while editing a variant product would pop open
  // this unrelated regular-product sheet on top of the variant form.
  const [inventorySheetOpen, setInventorySheetOpen] = useState(
    () => kind === "regular" && !!initialNewLocationId,
  );
  // Stock saved before per-location inventory existed has no location rows;
  // keep it so an unrelated edit + Save doesn't zero the product's stock.
  const [regularLegacyStockQty, setRegularLegacyStockQty] = useState(
    initialDraft?.regularLegacyStockQty ?? 0,
  );
  const regularStockQty = stockTotal({
    locationQuantities: regularLocationQuantities,
    legacyStockQty: regularLegacyStockQty,
  });
  // No UI edits materialFeel yet (mirrors "material" on the new-product
  // form) — round-tripped so opening an imported product and saving
  // doesn't drop it.
  const [regularBarcodes, setRegularBarcodes] = useState<BarcodeEntry[]>(
    initialDraft?.regularBarcodes ?? [],
  );
  const [regularMaterialFeel, setRegularMaterialFeel] = useState<string | null>(
    initialDraft?.regularMaterialFeel ?? null,
  );
  const [regularWeightGrams, setRegularWeightGrams] = useState<number | null>(
    initialDraft?.regularWeightGrams ?? null,
  );
  const [regularSku, setRegularSku] = useState(initialDraft?.regularSku ?? "");
  const [regularAdditionalImageUrls, setRegularAdditionalImageUrls] = useState<string[] | null>(
    initialDraft?.additionalImageUrls ?? null,
  );

  // Variant-mode state
  const [options, setOptions] = useState<VariantOption[]>(initialDraft?.options ?? []);
  // Pre-checks the just-created location (at 0 qty, same as the regular-
  // product path below) on the one row whose Inventory sheet sent the seller
  // to create it -- so returning lands with it already picked, not just
  // present in the list next time Edit Locations happens to be reopened.
  const [rows, setRows] = useState<VariantRow[]>(() => {
    const base = initialDraft?.rows ?? [];
    if (initialVariantInventoryContext?.kind !== "row" || !initialNewLocationId) return base;
    return base.map((r) =>
      r.key === initialVariantInventoryContext.rowKey &&
      !(initialNewLocationId in r.locationQuantities)
        ? { ...r, locationQuantities: { ...r.locationQuantities, [initialNewLocationId]: 0 } }
        : r,
    );
  });
  const [sizeMeasurements, setSizeMeasurements] = useState<SizeMeasurements>(
    initialDraft?.sizeMeasurements ?? {},
  );
  const [manualSize, setManualSize] = useState<ManualSize | null>(initialDraft?.manualSize ?? null);

  // A regular product has no Variant Size axis, so its own measurements (if
  // any were picked via the size chart) live under manualSize's value.
  const regularWeightEstimate = estimateWeight(
    chart,
    sizeMeasurements[manualSize?.value ?? ""] ?? {},
    material,
  );

  // Per-row suggestion for the variant matrix: prefer the row's own Size/
  // Material option values over the shared manualSize/material fallback,
  // since a variant product's rows can each be a different size or fabric.
  // Material is checked in three places, most-specific first: a real Material
  // option axis, then the row's own `material` column -- which is where the
  // Necessities picker writes for a variant product, since the product-level
  // `material` below is never persisted for one (see product-form/CLAUDE.md).
  // Missing that middle case meant the estimate button silently never showed
  // up for a seller who answered Material on the checklist.
  function estimateWeightForRow(row: VariantRow): WeightEstimate {
    const rowSize = row.options.find((o) => normalizeOptionName(o.name) === "size")?.value;
    const axisMaterial = row.options.find((o) => normalizeOptionName(o.name) === "material")?.value;
    const rowMaterial = axisMaterial?.trim() || row.material?.trim() || material;
    const measurements = sizeMeasurements[rowSize ?? manualSize?.value ?? ""] ?? {};
    return estimateWeight(chart, measurements, rowMaterial);
  }

  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [typeSwitchOpen, setTypeSwitchOpen] = useState(false);
  const [actionsSheetOpen, setActionsSheetOpen] = useState(false);
  const [descriptionSheetOpen, setDescriptionSheetOpen] = useState(false);
  const [collectionsSheetOpen, setCollectionsSheetOpen] = useState(false);
  const [linkContentOpen, setLinkContentOpen] = useState(false);
  const [collectionIds, setCollectionIds] = useState<string[]>(() => {
    const base = initialDraft?.collectionIds ?? [];
    if (initialNewCollectionId && !base.includes(initialNewCollectionId)) {
      return [...base, initialNewCollectionId];
    }
    return base;
  });
  const [tagsSheetOpen, setTagsSheetOpen] = useState(false);
  const [tagIds, setTagIds] = useState<string[]>(initialDraft?.tagIds ?? []);
  const [linkedPostIds, setLinkedPostIds] = useState<string[]>(initialDraft?.linkedPostIds ?? []);
  // A regular product's colour(s) (product_variants.colors); a variant
  // product's colour is its Color option axis instead.
  const [regularColors, setRegularColors] = useState<string[]>(initialDraft?.regularColors ?? []);
  // Automatic delivery or the seller's own, at their fees (product-delivery.ts).
  const [delivery, setDelivery] = useState<DeliveryForm>(
    initialDraft?.delivery ?? DEFAULT_DELIVERY,
  );
  // Whether `delivery` is the product's real setting: from a draft that has
  // one, or a read that worked. Until then saves leave it alone, so a failed
  // read (or a draft from before this setting) can't wipe the seller's fees.
  const [deliveryKnown, setDeliveryKnown] = useState(initialDraft?.delivery !== undefined);
  // A restored draft from before this setting skips the product load below,
  // so read the real one here; the card would otherwise show "Automatic".
  useEffect(() => {
    if (!initialDraft || deliveryKnown || !productId) return;
    let cancelled = false;
    void supabase
      .from("products")
      .select(DELIVERY_COLUMNS)
      .eq("id", productId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled || error || !data) return;
        setDelivery(deliveryFormFrom(data as DeliveryRow));
        setDeliveryKnown(true);
      });
    return () => {
      cancelled = true;
    };
  }, [initialDraft, deliveryKnown, productId]);
  const [necessitiesSheetOpen, setNecessitiesSheetOpen] = useState(false);
  const [necessitiesWarningOpen, setNecessitiesWarningOpen] = useState(false);
  const hasOwnContent = useHasOwnContent();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showRestoredBanner, setShowRestoredBanner] = useState(restoredFromAutosave);

  // Render the horizontal three-dot delete trigger in the shared store header.
  useEffect(() => {
    setRightAction(
      <button
        type="button"
        onClick={() => setActionsSheetOpen(true)}
        aria-label="Product actions"
        className="p-1 -mr-1 text-sd-ink"
      >
        <MoreHorizontal size={20} />
      </button>,
    );
    return () => setRightAction(null);
  }, [setRightAction]);

  // Loads the product once -- runs even when a stashed draft already seeded
  // every form field (the collection side-trip round-trip), because the
  // existing-variants baseline captured below has to reflect the database
  // regardless of whether the draft goes on to skip using this same fetch
  // to populate the form.
  useEffect(() => {
    if (!storeId || !productId) return;
    let cancelled = false;

    (async () => {
      // A product the seller just saved may still be mid-write in the
      // background; loading it now reads it half-built.
      await whenProductSaveSettled();
      if (cancelled) return;
      const { data, error: loadErr } = await supabase
        .from("products")
        .select(
          `id, title, description_short, product_type, status, manual_size_value, manual_size_system, pass_fees_to_buyer,
           product_variants(id, sku, price, compare_at_price, cost_price, stock_qty, material, colors, main_image_url, barcode, material_feel, weight_grams, additional_image_urls, continue_selling_out_of_stock, option1_value, option2_value, option3_value, product_variant_options(variant_id, option_id, value_id), product_variant_stock(location_id, quantity), product_variant_barcodes(type, value, position)),
           product_options(id, name, position, product_option_values(id, value, position)),
           product_collections(collection_id),
           product_tags(tag_id),
           post_product_tags(post_id),
           product_size_measurements(size_value, measurement_key, value_cm)`,
        )
        .eq("id", productId)
        .eq("store_id", storeId)
        .maybeSingle();

      if (cancelled) return;
      if (loadErr || !data) {
        // A draft already has a full form to show; only a fresh load with
        // nothing to fall back on needs the not-found state. Either way the
        // baseline this session could have vouched for never arrived --
        // saveIfNoVariantLoss treats "failed" as "can't confirm nothing's
        // being lost", not as "nothing exists to lose".
        if (!initialDraft) {
          setNotFound(true);
          setLoading(false);
        }
        setBaselineState("failed");
        return;
      }

      const product = data as unknown as LoadedProduct;

      const sortedOptions = [...product.product_options].sort((a, b) => a.position - b.position);
      const optionsState: VariantOption[] = sortedOptions.map((o) => ({
        name: o.name,
        values: [...o.product_option_values]
          .sort((a, b) => a.position - b.position)
          .map((v) => v.value),
      }));

      // value_id -> which option (by name) and which value it names, so a
      // variant's links can be turned into the {name, value} pairs the rest
      // of this form works with instead of raw ids.
      // product_variants.price always stores what the CUSTOMER pays. If the
      // seller chose to pass the fees on, the form has to show them their own
      // asking price again, not the grossed-up one.
      const passesFees = product.pass_fees_to_buyer;
      savedFees.current = passesFees;
      // A draft's prices were typed against the draft's own switch.
      if (initialDraft?.passFeesToBuyer === undefined) setPassFeesToBuyer(passesFees);
      const shownPrice = (stored: number | null) =>
        stored == null ? "" : String(passesFees ? sellerEntryFromCharged(stored) : stored);

      const valueLookup = new Map<string, VariantOptionValue>();
      for (const o of sortedOptions) {
        for (const v of o.product_option_values)
          valueLookup.set(v.id, { name: o.name, value: v.value });
      }
      const optionOrder = new Map(optionsState.map((o, i) => [o.name, i]));

      const variantOptionValues = new Map<string, VariantOptionValue[]>();
      for (const v of product.product_variants) {
        for (const link of v.product_variant_options) {
          const info = valueLookup.get(link.value_id);
          if (!info) continue;
          const arr = variantOptionValues.get(link.variant_id) ?? [];
          arr.push(info);
          variantOptionValues.set(link.variant_id, arr);
        }
      }
      for (const arr of variantOptionValues.values()) {
        arr.sort((a, b) => (optionOrder.get(a.name) ?? 0) - (optionOrder.get(b.name) ?? 0));
      }

      // A genuinely single-variant "regular" product (one product_variants
      // row, no option links at all) isn't a collection of individually
      // removable rows the way a variant product's combinations are -- it's
      // always fully rebuilt from the regular-mode fields on every save,
      // which isn't the "silently lost a row out of many" risk this baseline
      // exists to catch. But options.length alone can't tell that apart from
      // a LEGACY import (Bumpa) that writes several product_variants rows
      // with real stock/price using only the flat option1_value/etc columns
      // and zero product_options rows at all -- that shape has multiple real
      // rows to lose too, so it's judged by variant count, not option count.
      existingVariantsRef.current =
        optionsState.length > 0 || product.product_variants.length > 1
          ? product.product_variants.map((v) => {
              const optVals = variantOptionValues.get(v.id) ?? [];
              const stock =
                v.product_variant_stock.length > 0
                  ? v.product_variant_stock.reduce((sum, s) => sum + s.quantity, 0)
                  : (v.stock_qty ?? 0);
              const label =
                optVals.map((o) => o.value).join(" / ") ||
                [v.option1_value, v.option2_value, v.option3_value].filter(Boolean).join(" / ") ||
                v.sku ||
                "Variant";
              return { key: buildKey(optVals), label, stock };
            })
          : [];
      setBaselineState("ready");

      // Everything past this point only populates form fields, which a
      // restored draft already has -- the baseline above is the only reason
      // this fetch still needed to run at all in that case.
      if (initialDraft) return;

      // Falls back to the deprecated single-value column when the new table
      // has nothing for this variant -- an importer-written barcode (CSV,
      // Bumpa) only ever lands in that old column, never product_variant_
      // barcodes, so without this fallback opening and saving an imported
      // product would silently delete its barcode on the first edit.
      const toBarcodeEntries = (
        rows: { type: string; value: string; position: number }[],
        legacyBarcode: string | null,
      ): BarcodeEntry[] => {
        if (rows.length === 0) {
          return legacyBarcode?.trim() ? [{ type: "custom", value: legacyBarcode.trim() }] : [];
        }
        return [...rows]
          .sort((a, b) => a.position - b.position)
          .map((r) => ({ type: toBarcodeType(r.type), value: r.value }));
      };

      const kindState: ProductKind = optionsState.length > 0 ? "variant" : "regular";

      if (kindState === "variant") {
        // Every combo the option set allows, not just the ones that became
        // variants — an unchecked combination has no product_variants row at
        // all, so without regenerating the full set here it would silently
        // come back checked (VariantMatrixBuilder defaults a combo with no
        // match to selected: true) the next time this product is opened.
        const byKey = new Map(
          product.product_variants.map((v) => {
            const optVals = variantOptionValues.get(v.id) ?? [];
            return [buildKey(optVals), v] as const;
          }),
        );

        const rowsState: VariantRow[] = cartesian(optionsState).map((combo) => {
          const key = buildKey(combo);
          const v = byKey.get(key);
          if (!v) {
            return {
              key,
              options: combo,
              selected: false,
              price: "",
              compareAtPrice: "",
              costPrice: "",
              sku: "",
              mainImageUrl: "",
              continueSellingOutOfStock: false,
              locationQuantities: {},
            };
          }
          return {
            key,
            options: combo,
            selected: true,
            price: shownPrice(v.price),
            compareAtPrice: v.compare_at_price != null ? String(v.compare_at_price) : "",
            costPrice: v.cost_price != null ? String(v.cost_price) : "",
            sku: v.sku ?? "",
            mainImageUrl: v.main_image_url ?? "",
            continueSellingOutOfStock: v.continue_selling_out_of_stock,
            locationQuantities: Object.fromEntries(
              v.product_variant_stock.map((s) => [fromLocationId(s.location_id), s.quantity]),
            ),
            legacyStockQty: v.product_variant_stock.length === 0 ? (v.stock_qty ?? 0) : undefined,
            barcodes: toBarcodeEntries(v.product_variant_barcodes, v.barcode),
            material: v.material,
            materialFeel: v.material_feel,
            weightGrams: v.weight_grams,
            additionalImageUrls: v.additional_image_urls,
          };
        });

        setOptions(optionsState);
        setRows(rowsState);
        setMainImageUrl(product.product_variants[0]?.main_image_url ?? "");
      } else {
        const v = product.product_variants[0];
        setPrice(shownPrice(v?.price ?? null));
        setCompareAtPrice(v?.compare_at_price != null ? String(v.compare_at_price) : "");
        setCostPrice(v?.cost_price != null ? String(v.cost_price) : "");
        setMaterial(v?.material ?? "");
        setRegularColors(v?.colors ?? []);
        setMainImageUrl(v?.main_image_url ?? "");
        setRegularBarcodes(v ? toBarcodeEntries(v.product_variant_barcodes, v.barcode) : []);
        setRegularSku(v?.sku ?? "");
        setRegularContinueSellingOutOfStock(v?.continue_selling_out_of_stock ?? false);
        setRegularLocationQuantities(
          Object.fromEntries(
            (v?.product_variant_stock ?? []).map((s) => [
              fromLocationId(s.location_id),
              s.quantity,
            ]),
          ),
        );
        setRegularLegacyStockQty(
          (v?.product_variant_stock ?? []).length === 0 ? (v?.stock_qty ?? 0) : 0,
        );
        setRegularMaterialFeel(v?.material_feel ?? null);
        setRegularWeightGrams(v?.weight_grams ?? null);
        setRegularAdditionalImageUrls(v?.additional_image_urls ?? null);
      }

      setKind(kindState);
      setStatus(product.status === "active" ? "active" : "draft");
      setTitle(product.title ?? "");
      setDescriptionShort(product.description_short ?? "");
      setCategoryPath(
        product.product_type ? (categoryPathFromProductType(product.product_type) ?? []) : [],
      );

      if (product.manual_size_value && product.manual_size_system) {
        setManualSize({ value: product.manual_size_value, system: product.manual_size_system });
      }

      const measurements: SizeMeasurements = {};
      for (const m of product.product_size_measurements) {
        measurements[m.size_value] ??= {};
        measurements[m.size_value][m.measurement_key] = m.value_cm;
      }
      setSizeMeasurements(measurements);

      setCollectionIds((prev) => {
        const fromDb = product.product_collections.map((c) => c.collection_id);
        return initialNewCollectionId && !fromDb.includes(initialNewCollectionId)
          ? [...fromDb, initialNewCollectionId]
          : fromDb.length
            ? fromDb
            : prev;
      });
      setTagIds(product.product_tags.map((t) => t.tag_id));
      setLinkedPostIds(product.post_product_tags.map((l) => l.post_id));

      // The delivery setting (product-delivery.ts). Before setLoading, so the
      // autosave baseline already holds it.
      const { data: deliveryRow, error: deliveryErr } = await supabase
        .from("products")
        .select(DELIVERY_COLUMNS)
        .eq("id", productId)
        .maybeSingle();
      if (cancelled) return;
      if (!deliveryErr && deliveryRow) {
        setDelivery(deliveryFormFrom(deliveryRow as DeliveryRow));
        setDeliveryKnown(true);
      }

      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId, productId, initialDraft]);

  function toggleTag(id: string) {
    setTagIds((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
  }

  // Shared by both side-trips below — a seller can leave this form to create
  // a collection or a pickup location mid-edit, and either way needs the
  // whole draft stashed so nothing edited so far is lost on return.
  function currentDraft() {
    return {
      productId,
      kind,
      status,
      mainImageUrl,
      additionalImageUrls: regularAdditionalImageUrls,
      title,
      descriptionShort,
      categoryPath,
      price,
      passFeesToBuyer,
      compareAtPrice,
      costPrice,
      stockQty: regularStockQty,
      regularContinueSellingOutOfStock,
      regularLocationQuantities,
      regularWeightGrams,
      regularSku,
      regularBarcodes,
      regularMaterialFeel,
      material,
      options,
      rows,
      collectionIds,
      sizeMeasurements,
      manualSize,
      tagIds,
      linkedPostIds,
      regularColors,
      regularLegacyStockQty,
      ...(deliveryKnown ? { delivery } : {}),
    };
  }

  // Baseline = the form exactly as it came out of the DB load (or out of a
  // restored draft). Anything identical to it is not "unsaved progress".
  const autosaveBaseline = useRef<string | null>(null);

  // Debounced localStorage autosave — the only thing that survives a hard
  // refresh. Guarded on `loading` so the still-fetching, mostly-blank form
  // doesn't overwrite a real autosave before the DB load has populated it.
  // Only writes once the form actually differs from that baseline: merely
  // opening a product must NOT leave a draft behind, otherwise the next open
  // would skip the DB fetch and show stale data with a bogus "restored"
  // banner. Back at baseline (undo, or save) means the draft is dropped.
  useEffect(() => {
    if (loading) return;
    const snapshot = JSON.stringify(currentDraft());
    if (autosaveBaseline.current === null) {
      autosaveBaseline.current = snapshot;
      return;
    }
    if (snapshot === autosaveBaseline.current) {
      clearAutosavedDraft(productId);
      return;
    }
    const t = setTimeout(() => writeAutosavedDraft(productId, currentDraft()), 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, JSON.stringify(currentDraft())]);

  // Cancel is not Save (product-form/CLAUDE.md). With unsaved edits it asks
  // first; leaving drops them and the autosaved copy, so they don't come
  // back as "restored" the next time this product opens.
  const [discardOpen, setDiscardOpen] = useState(false);
  const pendingBack = useRef<(() => void) | null>(null);

  function hasUnsavedEdits(): boolean {
    if (restoredFromAutosave || handoffDraft) return true;
    const baseline = autosaveBaseline.current;
    return baseline !== null && JSON.stringify(currentDraft()) !== baseline;
  }

  function leaveDiscarding() {
    clearAutosavedDraft(productId);
    pendingBack.current?.();
    pendingBack.current = null;
  }

  function cancelEditing(back: () => void) {
    pendingBack.current = back;
    if (hasUnsavedEdits()) setDiscardOpen(true);
    else leaveDiscarding();
  }

  // Blocked while a photo is still uploading, same reasoning as the Save
  // gate: stashProductDraft snapshots mainImageUrl/etc as-is, and a still-
  // uploading field holds an object-URL preview. Unlike Save, there's no
  // second chance to catch this later -- by the time the seller returns from
  // the side-trip the upload has long since resolved (or been revoked) off
  // in the background with nothing left to patch the frozen draft, so the
  // photo would come back blank and Save would refuse to work at all with no
  // way to recover except removing and re-adding it.
  // Backstop for hasPendingUploads() below, same reasoning as product-
  // save.ts's hasBlobImageUrl: that only reports uploads still IN FLIGHT, so
  // a photo whose upload already failed (or got dismissed from the toast)
  // has fallen out of it while its object-URL preview is still sitting in
  // one of these fields -- stashProductDraft would freeze that dead blob:
  // url into the draft with no upload left anywhere to ever patch it.
  function hasBlobImagePending() {
    if (mainImageUrl.startsWith("blob:")) return true;
    if ((regularAdditionalImageUrls ?? []).some((u) => u.startsWith("blob:"))) return true;
    return rows.some(
      (r) =>
        r.mainImageUrl.startsWith("blob:") ||
        (r.additionalImageUrls ?? []).some((u) => u.startsWith("blob:")),
    );
  }

  function handleCreateCollection() {
    // A page-level error banner would be invisible here -- this is reachable
    // from inside the (also full-screen) Collections sheet, which is stacked
    // on top of it. alert() is the one thing guaranteed to surface regardless
    // of how many sheets deep the tap that triggered it was.
    if (hasPendingUploads() || hasBlobImagePending()) {
      alert("Wait for your photos to finish uploading before doing that");
      return;
    }
    stashProductDraft(currentDraft());
    navigate({ to: "/store/collections/new" });
  }

  // `context` is only passed from inside the variant wizard (a specific
  // row's Inventory sheet, or the bulk "Apply to all" one) -- the regular
  // product's own Inventory sheet calls this with `pendingRegular` instead.
  // Reachable from as deep as Variants -> Inventory -> Edit locations, so
  // same alert() reasoning as handleCreateCollection above.
  //
  // Both `context.pending` (variant row) and `pendingRegular` (regular
  // product) exist because whatever the seller already toggled/checked in
  // that still-open Inventory sheet only reaches this page's own state via
  // that sheet's OWN Save button -- which hasn't fired yet here. Folding it
  // into the stashed draft directly (rather than relying on a setRows/
  // setRegular* call landing before this reads state) is required: both
  // happen inside the same synchronous click, and React doesn't apply a
  // state update to this render's closure until after it returns.
  function handleCreateLocation(
    context?: VariantInventoryContext,
    pendingRegular?: InventoryValues,
  ) {
    if (hasPendingUploads() || hasBlobImagePending()) {
      alert("Wait for your photos to finish uploading before doing that");
      return;
    }
    if (context) setPendingVariantInventoryContext(context);
    const draft = currentDraft();
    // The Delivery card's edits are the product's, not the row's.
    const sheetDelivery = context?.pending?.delivery ?? pendingRegular?.delivery;
    if (sheetDelivery) draft.delivery = sheetDelivery;
    if (context?.kind === "row") {
      const { delivery: _rowDelivery, ...pending } = context.pending;
      draft.rows = draft.rows.map((r) => (r.key === context.rowKey ? { ...r, ...pending } : r));
    } else if (pendingRegular) {
      draft.regularContinueSellingOutOfStock = pendingRegular.continueSellingOutOfStock;
      draft.regularLocationQuantities = pendingRegular.locationQuantities;
      draft.regularSku = pendingRegular.sku;
      draft.regularBarcodes = pendingRegular.barcodes;
    }
    stashProductDraft(draft);
    navigate({ to: "/store/locations/new" });
  }

  const selectedRows = rows.filter((r) => r.selected);

  function handleTypeSwitch(next: ProductKind) {
    setTypeSwitchOpen(false);
    // The colour comes along: regular keeps it on the variant row, variant
    // as a Color option (see carryColorsAcrossKinds).
    const carried = carryColorsAcrossKinds(next, options, regularColors);
    if (carried.options !== options) setOptions(carried.options);
    if (carried.regularColors !== regularColors) setRegularColors(carried.regularColors);
    setKind(next);
  }

  // product_tags has no ON DELETE CASCADE on product_id (unlike its sibling
  // tables — product_variants/product_options/product_collections/
  // product_size_measurements all cascade), so a tagged product must have its
  // tags cleared first or the products delete fails on the FK constraint.
  async function handleDeleteProduct() {
    const { error: tagsErr } = await supabase
      .from("product_tags")
      .delete()
      .eq("product_id", productId);
    if (tagsErr) throw new Error(tagsErr.message);

    const { error: productErr } = await supabase.from("products").delete().eq("id", productId);
    if (productErr) throw new Error(productErr.message);

    clearAutosavedDraft(productId);
    navigate({ to: "/store/products", search: { checklist } });
  }

  function handleSave() {
    if (!storeId) {
      setError("No store found on this account");
      return;
    }
    if (!title.trim()) {
      setError("Title is required");
      return;
    }

    // A still-uploading photo's field currently holds an object-URL preview
    // (see MediaSection/VariantCombinationsSheet's background-upload use) --
    // saving now would write that blob: url straight into the database
    // instead of the real one, permanently broken the moment this tab closes.
    if (hasPendingUploads()) {
      setError("Wait for your photos to finish uploading before saving");
      return;
    }

    if (kind === "regular") {
      if (!price.trim()) {
        setError("Price is required");
        setPriceSheetOpen(true);
        return;
      }
    } else {
      if (rows.length === 0) {
        setError("Add at least one option value to generate variants");
        return;
      }
      if (selectedRows.length === 0) {
        setError("Select at least one variant combination");
        return;
      }
      const missingPrice = selectedRows.find((r) => !r.price.trim());
      if (missingPrice) {
        setError("Every selected variant needs a price");
        return;
      }
    }

    // Necessities (including having picked a category at all, without
    // which there's nothing to check) don't block Save -- a seller can
    // always save, published or as a draft, missing details and all. This
    // is just a heads-up with a chance to go fix it first; "Link content"
    // is left out of what counts as missing while saving as a draft, since
    // it depends on a post/draft existing at all, which is outside this
    // form's control (see allNecessitiesFilled).
    const hasCategory = categoryPath.length > 0;
    const necessitiesOk =
      hasCategory &&
      allNecessitiesFilled(
        categoryPath,
        kind,
        options,
        material,
        sizeMeasurements,
        manualSize,
        rows,
        regularWeightGrams,
        linkedPostIds,
        status,
        hasOwnContent,
        regularColors,
      );
    // Off with the rest of Necessities (product-form-flags.ts).
    if (NECESSITIES_ENABLED && !necessitiesOk) {
      setError("");
      setNecessitiesWarningOpen(true);
      return;
    }

    saveIfNoVariantLoss();
  }

  // Last gate, right before the actual write, reached both from handleSave's
  // own tail AND from the necessities dialog's "Save anyway" (which used to
  // call performSave directly, skipping this entirely). performSave's
  // payload rebuilds every variant from `rows`/`kind` from scratch (see
  // product-save.ts's runUpdate) -- anything that exists in the database
  // right now (existingVariantsRef, captured on load) but isn't in the
  // current selection is about to be permanently deleted. Switching away
  // from "variant" kind entirely counts too: nothing keyed by row survives
  // that, so every existing variant shows up as removed.
  function saveIfNoVariantLoss() {
    // The fetch this baseline comes from is fired unconditionally on mount,
    // but a restored draft paints the whole form (Save included) before
    // that fetch can possibly have resolved -- exactly the window a seller
    // who just unchecked a variant in a PRIOR session is likely to hit Save
    // in. A brief, self-resolving "try again" beats either blocking Save
    // outright until it's ready or silently trusting an empty baseline.
    if (baselineState === "pending") {
      setError("Still checking your current variants — try Save again in a moment.");
      return;
    }
    // The fetch came back empty/errored while a draft was still trusted to
    // show the form -- there's no baseline to diff against, but that means
    // "unconfirmed", not "nothing exists to lose". Warn unconditionally
    // rather than let a failed request silently disable the entire safety
    // net for the rest of this session.
    if (baselineState === "failed") {
      setVariantLossWarning("unknown");
      return;
    }
    const currentKeys =
      kind === "variant" ? new Set(selectedRows.map((r) => r.key)) : new Set<string>();
    const removedVariants = existingVariantsRef.current.filter((v) => !currentKeys.has(v.key));
    if (removedVariants.length > 0) {
      setVariantLossWarning(removedVariants);
      return;
    }
    performSave();
  }

  function confirmSaveDespiteVariantLoss() {
    setVariantLossWarning(null);
    performSave();
  }

  // Every save path ends here. A draft is invisible on the storefront, so
  // stop and say so (with a one-tap publish) before writing one.
  function performSave() {
    if (status === "draft") {
      setDraftWarningOpen(true);
      return;
    }
    writeProduct("active");
  }

  function writeProduct(finalStatus: "draft" | "active") {
    setSaving(true);
    setError("");

    // Fired without awaiting: this used to block the whole page until every
    // update/delete/insert finished (a dozen+ sequential round trips for a
    // variant product), leaving the seller stuck here with nothing to do.
    // startProductSave runs the write sequence in the background and reports
    // progress/errors via ProductSaveToast, so navigating away immediately
    // is safe.
    if (savedFees.current !== null && savedFees.current !== passFeesToBuyer) {
      rememberFeesChoice(storeId!, passFeesToBuyer);
    }
    startProductSave({
      mode: "update",
      productId,
      storeId: storeId!,
      title,
      descriptionShort,
      categoryName: productTypeForPath(categoryPath),
      status: finalStatus,
      manualSize,
      kind,
      passFeesToBuyer,
      price,
      compareAtPrice,
      costPrice,
      material,
      regularContinueSellingOutOfStock,
      regularLocationQuantities,
      regularLegacyStockQty,
      regularWeightGrams,
      regularSku,
      regularBarcodes,
      regularMaterialFeel,
      mainImageUrl,
      regularAdditionalImageUrls,
      options,
      rows,
      sizeMeasurements,
      collectionIds,
      tagIds,
      linkedPostIds,
      regularColors,
      delivery: deliveryKnown ? delivery : undefined,
    });
    // Same reasoning as the new-product page's performSave: cleared here,
    // synchronously, rather than left to product-save.ts's own deferred
    // clearAutosavedDraft (which only runs once the background update's
    // real DB writes finish). Save is treated as committed the instant we
    // navigate away below, so this product's autosave slot has to be wiped
    // in that same instant -- otherwise quickly reopening this same
    // product's edit page, before the background write resolves, restores
    // the stale pre-save draft (with a "Restored your unsaved progress"
    // banner) over data that was, in fact, already saved.
    clearAutosavedDraft(productId);
    navigate({ to: "/store/products", search: { checklist } });
  }

  if (storeLoading || loading) {
    return (
      <div className="min-h-dvh bg-sd-surface flex items-center justify-center">
        <Spinner className="text-sd-ink-faint" />
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="min-h-dvh bg-sd-surface px-4 py-8">
        <p className="text-sm text-sd-ink-muted mb-4">
          This product doesn't exist, or isn't on your store.
        </p>
        <button
          type="button"
          onClick={() => navigate({ to: "/store/products", search: { checklist } })}
          className="text-sm font-medium text-sd-ink"
        >
          Back to products
        </button>
      </div>
    );
  }

  // Copy for the variant-loss AlertDialog below, branched three ways: the
  // baseline fetch failed (generic, can't-confirm wording); the seller
  // switched this product to "regular" kind entirely (every existing
  // variant is being replaced by one price/stock, which reads very
  // differently from "you deleted some rows" even though the underlying
  // risk -- and the dialog it reuses -- is the same); or the ordinary case,
  // some selected combinations no longer match what's saved.
  let variantLossDialog: { title: string; description: string } | null = null;
  if (variantLossWarning === "unknown") {
    variantLossDialog = {
      title: "Continue without checking your current variants?",
      description:
        "We couldn't confirm what's currently saved for this product. If a variant or option was removed since it loaded, saving now could delete it permanently.",
    };
  } else if (variantLossWarning) {
    const count = variantLossWarning.length;
    const labels = variantLossWarning
      .slice(0, 5)
      .map((v) => v.label)
      .join(", ");
    const more = count > 5 ? `, and ${count - 5} more` : "";
    const totalStock = variantLossWarning.reduce((sum, v) => sum + v.stock, 0);
    variantLossDialog =
      kind !== "variant"
        ? {
            title: "Convert to a regular product?",
            description: `Its ${count} variation${count === 1 ? "" : "s"} (${totalStock} units in stock) will be replaced by a single price and stock count. This can't be undone.`,
          }
        : {
            title: `Delete ${count} variant${count === 1 ? "" : "s"}?`,
            description: `${labels}${more} — ${totalStock} units in stock combined. This can't be undone.`,
          };
  }

  return (
    // From the setup checklist: the setup look (blue wash; the dashboard
    // header above carries the wave, this bar stays plain).
    <div className={`min-h-dvh pb-10 ${checklist ? "sd-step-bg" : "bg-gray-50"}`}>
      <div
        className={`sticky top-14 z-20 px-4 h-14 flex items-center justify-between ${
          checklist ? "sd-step-footer" : "bg-white/95 backdrop-blur border-b border-gray-300"
        }`}
      >
        <BackButton
          icon="chevron"
          size={18}
          label="Cancel"
          ariaLabel="Cancel"
          className="text-sm text-sd-ink-muted flex items-center gap-0.5 -ml-1"
          onIntercept={cancelEditing}
        />
        <DiscardChangesDialog
          open={discardOpen}
          onKeepEditing={() => setDiscardOpen(false)}
          onDiscard={() => {
            setDiscardOpen(false);
            leaveDiscarding();
          }}
        />
        <button
          onClick={() => setTypeSwitchOpen(true)}
          type="button"
          className="text-sm font-medium text-sd-ink flex items-center gap-1"
        >
          {kind === "regular" ? "Regular product" : "Product with variations"}
          <ChevronDown size={14} className="text-sd-ink-faint" />
        </button>
      </div>
      {/* Desktop: the form in the outlined panel, under the sticky bar. */}
      <DesktopPanel narrow>
        {showRestoredBanner && (
          <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-xl bg-sd-elevated px-3 py-2.5">
            <p className="text-xs text-sd-ink-muted">
              Restored your unsaved progress from last time.
            </p>
            <button
              type="button"
              onClick={() => setShowRestoredBanner(false)}
              className="text-xs font-medium text-sd-ink shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {error && <p className="px-4 pt-3 text-sm text-sd-danger-ink">{error}</p>}

        {/* On a wide screen the photo card is a centred square-ish block rather
          than a full-width strip. */}
        <div
          className={`mx-4 mt-4 rounded-3xl border border-gray-300 bg-white overflow-hidden ${
            mainImageUrl ? "" : "md:h-[260px] md:flex md:flex-col md:justify-center"
          }`}
        >
          <MediaSection
            mainImageUrl={mainImageUrl}
            onChange={setMainImageUrl}
            additionalImageUrls={regularAdditionalImageUrls ?? []}
            onAdditionalChange={(urls) =>
              setRegularAdditionalImageUrls(urls.length > 0 ? urls : null)
            }
            noDivider
          />
        </div>

        <div className="mx-4 mt-4 mb-4 rounded-3xl border border-gray-300 bg-white overflow-hidden">
          <DetailsSection
            noDivider
            title={title}
            setTitle={setTitle}
            descriptionShort={descriptionShort}
            onOpenDescription={() => setDescriptionSheetOpen(true)}
            categoryPath={categoryPath}
            onOpenCategoryPicker={() => setCategoryPickerOpen(true)}
            price={price}
            compareAtPrice={compareAtPrice}
            onOpenPriceSheet={() => setPriceSheetOpen(true)}
            showPrice={kind === "regular"}
          />
        </div>

        {/* Stock and organise, as cards -- same layout as the new-product page. */}
        {(kind === "regular" || storeId) && (
          <div className="mx-4 rounded-3xl border border-gray-300 bg-white overflow-hidden">
            {kind === "regular" ? (
              <InventorySection
                available={regularStockQty}
                locationCount={Object.keys(regularLocationQuantities).length}
                onOpen={() => setInventorySheetOpen(true)}
                noDivider
              />
            ) : (
              storeId && (
                <VariantMatrixBuilder
                  options={options}
                  setOptions={setOptions}
                  rows={rows}
                  setRows={setRows}
                  mainImageUrl={mainImageUrl}
                  additionalImageUrls={regularAdditionalImageUrls ?? []}
                  passFeesToBuyer={passFeesToBuyer}
                  onChangePassFeesToBuyer={setPassFeesToBuyer}
                  delivery={delivery}
                  onChangeDelivery={(d) => {
                    setDelivery(d);
                    setDeliveryKnown(true);
                  }}
                  storeId={storeId}
                  onCreateLocation={handleCreateLocation}
                  estimateWeightForRow={estimateWeightForRow}
                  initialInventoryContext={initialVariantInventoryContext}
                  initialNewLocationId={initialNewLocationId}
                  onInventoryContextConsumed={() => setInitialVariantInventoryContext(null)}
                  noDivider
                />
              )
            )}
          </div>
        )}
        {!NECESSITIES_ENABLED && kind === "regular" && (
          <div className="mx-4 mt-4 rounded-3xl border border-gray-300 bg-white overflow-hidden">
            <DeliveryWeightRow
              grams={regularWeightGrams}
              onChange={setRegularWeightGrams}
              categoryName={productTypeForPath(categoryPath)}
              title={title}
              estimate={regularWeightEstimate}
            />
          </div>
        )}

        <div className="mx-4 mt-4 rounded-3xl border border-gray-300 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setCollectionsSheetOpen(true)}
            className="w-full flex items-center justify-between px-4 py-4 text-left"
          >
            <span className="flex items-center gap-3 text-[15px] text-sd-ink">
              <Tag size={18} className="text-sd-ink-faint" />
              <span>
                Collections <span className="text-sd-ink-faint">(optional)</span>
              </span>
            </span>
            <span className="flex items-center gap-2">
              {collectionIds.length > 0 && (
                <span className="text-xs text-sd-ink-faint">{collectionIds.length} selected</span>
              )}
              <ChevronRight size={16} className="text-sd-ink-faint" />
            </span>
          </button>
        </div>
        {/* Link content: the posts and drafts this product shows on (the
              feed's linked products). Not while the setup checklist walks a
              new seller through their first product -- there's no content to
              link yet, and posting comes as a later step. */}
        {!checklist && (
          <div className="mx-4 mt-4 rounded-3xl border border-gray-300 bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setLinkContentOpen(true)}
              className="w-full flex items-center justify-between px-4 py-4 text-left"
            >
              <span className="flex items-center gap-3 text-[15px] text-sd-ink">
                <Clapperboard size={18} className="text-sd-ink-faint" />
                <span>
                  Link content <span className="text-sd-ink-faint">(optional)</span>
                </span>
              </span>
              <span className="flex items-center gap-2">
                {linkedPostIds.length > 0 && (
                  <span className="text-xs text-sd-ink-faint">{linkedPostIds.length} linked</span>
                )}
                <ChevronRight size={16} className="text-sd-ink-faint" />
              </span>
            </button>
          </div>
        )}
        {/* Off for now -- see product-form-flags.ts. */}
        {(TAGS_ENABLED || NECESSITIES_ENABLED) && (
          <div className="mx-4 mt-4 rounded-3xl border border-gray-300 bg-white overflow-hidden divide-y divide-gray-300">
            {TAGS_ENABLED && (
              <StubRow
                icon={<Hash size={18} />}
                label="Tags"
                isLast
                onClick={() => setTagsSheetOpen(true)}
              />
            )}
            {NECESSITIES_ENABLED && (
              <StubRow
                icon={<ListChecks size={18} />}
                label="Necessities"
                isLast
                onClick={() => setNecessitiesSheetOpen(true)}
              />
            )}
          </div>
        )}

        {categoryPickerOpen && (
          <CategoryPicker
            onSelect={(path) => {
              setCategoryPath(path);
              setCategoryPickerOpen(false);
            }}
            onClose={() => setCategoryPickerOpen(false)}
          />
        )}

        {priceSheetOpen && (
          <PricingSheet
            price={price}
            compareAtPrice={compareAtPrice}
            costPrice={costPrice}
            onChangePrice={setPrice}
            onChangeCompareAtPrice={setCompareAtPrice}
            onChangeCostPrice={setCostPrice}
            passFeesToBuyer={passFeesToBuyer}
            onChangePassFeesToBuyer={setPassFeesToBuyer}
            onClose={() => setPriceSheetOpen(false)}
          />
        )}

        {inventorySheetOpen && storeId && (
          <InventorySheet
            storeId={storeId}
            initial={{
              continueSellingOutOfStock: regularContinueSellingOutOfStock,
              locationQuantities: regularLocationQuantities,
              sku: regularSku,
              barcodes: regularBarcodes,
              delivery,
            }}
            initialLocationsPickerOpen={!!initialNewLocationId}
            onCreateLocation={(current) => handleCreateLocation(undefined, current)}
            onSave={(values: InventoryValues) => {
              setRegularContinueSellingOutOfStock(values.continueSellingOutOfStock);
              setRegularLocationQuantities(values.locationQuantities);
              setRegularSku(values.sku);
              setRegularBarcodes(values.barcodes);
              if (values.delivery) {
                setDelivery(values.delivery);
                setDeliveryKnown(true);
              }
              setInventorySheetOpen(false);
            }}
            onCancel={() => setInventorySheetOpen(false)}
          />
        )}

        {typeSwitchOpen && (
          <ProductTypeSwitchSheet
            current={kind}
            onSelect={handleTypeSwitch}
            onClose={() => setTypeSwitchOpen(false)}
          />
        )}

        {actionsSheetOpen && (
          <ProductActionsSheet
            onClose={() => setActionsSheetOpen(false)}
            onDelete={handleDeleteProduct}
          />
        )}

        {descriptionSheetOpen && (
          <DescriptionSheet
            value={descriptionShort}
            onSave={(html) => {
              setDescriptionShort(html);
              setDescriptionSheetOpen(false);
            }}
            onClose={() => setDescriptionSheetOpen(false)}
          />
        )}

        {collectionsSheetOpen && storeId && (
          <CollectionsSheet
            storeId={storeId}
            selectedIds={collectionIds}
            onDone={(ids) => {
              setCollectionIds(ids);
              setCollectionsSheetOpen(false);
            }}
            onClose={() => setCollectionsSheetOpen(false)}
            onCreateNew={handleCreateCollection}
            currentProductId={productId}
          />
        )}

        {linkContentOpen && (
          <LinkContentSheet
            linkedIds={linkedPostIds}
            onChange={setLinkedPostIds}
            onClose={() => setLinkContentOpen(false)}
          />
        )}

        {tagsSheetOpen && storeId && (
          <TagsSheet
            storeId={storeId}
            selectedIds={tagIds}
            onToggle={toggleTag}
            onClose={() => setTagsSheetOpen(false)}
          />
        )}

        {necessitiesSheetOpen && (
          <NecessitiesSheet
            categoryPath={categoryPath}
            kind={kind}
            options={options}
            onChangeOptions={setOptions}
            material={material}
            onChangeMaterial={setMaterial}
            sizeMeasurements={sizeMeasurements}
            onChangeSizeMeasurements={setSizeMeasurements}
            manualSize={manualSize}
            onChangeManualSize={setManualSize}
            rows={rows}
            onChangeRows={setRows}
            estimateWeightForRow={estimateWeightForRow}
            regularWeightGrams={regularWeightGrams}
            regularWeightEstimate={regularWeightEstimate}
            onChangeRegularWeightGrams={setRegularWeightGrams}
            linkedPostIds={linkedPostIds}
            onChangeLinkedPostIds={setLinkedPostIds}
            regularColors={regularColors}
            onChangeRegularColors={setRegularColors}
            onClose={() => setNecessitiesSheetOpen(false)}
          />
        )}

        {draftWarningOpen && (
          <DraftWarningDialog
            onPublish={() => {
              setDraftWarningOpen(false);
              setStatus("active");
              writeProduct("active");
            }}
            onKeepDraft={() => {
              setDraftWarningOpen(false);
              writeProduct("draft");
            }}
            onCancel={() => setDraftWarningOpen(false)}
          />
        )}

        {necessitiesWarningOpen && (
          <NecessitiesWarningDialog
            reviewLabel={categoryPath.length === 0 ? "Pick a category" : "Review necessities"}
            onReview={() => {
              setNecessitiesWarningOpen(false);
              if (categoryPath.length === 0) setCategoryPickerOpen(true);
              else setNecessitiesSheetOpen(true);
            }}
            onSaveAnyway={() => {
              setNecessitiesWarningOpen(false);
              saveIfNoVariantLoss();
            }}
            onCancel={() => setNecessitiesWarningOpen(false)}
          />
        )}

        <AlertDialog
          open={variantLossWarning !== null}
          onOpenChange={(open) => !open && setVariantLossWarning(null)}
        >
          <AlertDialogContent className="max-w-[92vw] rounded-2xl">
            <AlertDialogHeader>
              <AlertDialogTitle>{variantLossDialog?.title}</AlertDialogTitle>
              <AlertDialogDescription>{variantLossDialog?.description}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="rounded-full">Go back</AlertDialogCancel>
              <AlertDialogAction
                onClick={confirmSaveDespiteVariantLoss}
                className="bg-sd-ink text-sd-bg rounded-full"
              >
                Delete and save
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <div className="mx-4 mt-4 rounded-3xl border border-gray-300 bg-white p-4">
          <p className="text-[15px] font-semibold text-sd-ink mb-3">Product Status</p>
          <StatusToggle value={status} onChange={setStatus} />
        </div>

        <div className="px-4 pt-4">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !storeId}
            className="mx-auto block w-full md:max-w-sm bg-sd-accent text-sd-on-accent text-[15px] font-semibold rounded-full py-3.5 active:bg-sd-accent-pressed disabled:opacity-50 oak-motion-control active:scale-[0.98]"
          >
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </DesktopPanel>
    </div>
  );
}

import { StatusPicker } from "@/components/product-form/StatusPicker";
import { DiscardChangesDialog } from "@/components/product-form/DiscardChangesDialog";
import { DraftWarningDialog } from "@/components/product-form/DraftWarningDialog";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { ChevronRight, Check, ImageIcon, Plus } from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { pathTarget } from "@/lib/nav-hierarchy";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { MediaSection } from "@/components/product-form/MediaSection";
import { DescriptionSheet } from "@/components/product-form/DescriptionSheet";
import { ProductsSheet } from "@/components/product-form/ProductsSheet";
import {
  hasPendingProductDraft,
  peekPendingProductDraftId,
  setPendingNewCollectionId,
} from "@/lib/product-draft-handoff";
import { useActiveStoreId } from "@/hooks/use-own-store";
import { hasPendingUploads } from "@/lib/background-upload";
import { DesktopPanel } from "@/components/store/DesktopPanel";

export const Route = createFileRoute("/store/collections_/new")({
  component: NewCollection,
});

type ProductRow = { id: string; title: string | null; main_image_url: string | null };

/** Same lookup as the edit page, for the list of picked products. */
async function loadProductRows(ids: string[]): Promise<ProductRow[]> {
  if (ids.length === 0) return [];
  const { data } = await supabase
    .from("products")
    .select("id, title, product_variants(main_image_url)")
    .in("id", ids);
  return (data ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    main_image_url: r.product_variants?.[0]?.main_image_url ?? null,
  }));
}

function stripHtml(html: string) {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function NewCollection() {
  const navigate = useNavigate();
  const { storeId } = useActiveStoreId();

  const [imageUrl, setImageUrl] = useState("");
  const [additionalImageUrls, setAdditionalImageUrls] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState(""); // HTML
  const [descriptionSheetOpen, setDescriptionSheetOpen] = useState(false);
  const [productIds, setProductIds] = useState<string[]>([]);
  const [productsSheetOpen, setProductsSheetOpen] = useState(false);
  const [rows, setRows] = useState<Record<string, ProductRow>>({});
  // Starts as a draft, same as a new product -- saving one asks first (see
  // DraftWarningDialog), so nobody ends up with an invisible collection
  // without knowing it.
  // Active by default, like a new product: a collection someone just built
  // is usually meant to be seen.
  const [status, setStatus] = useState<"draft" | "active">("active");
  const [draftWarningOpen, setDraftWarningOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const pendingBack = useRef<(() => void) | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Set once the `collections` row itself is created -- lets a failed
  // product-attach step be retried on its own (tap Save again) without
  // re-inserting the collection and creating a duplicate.
  const [createdCollectionId, setCreatedCollectionId] = useState<string | null>(null);

  const hasDescription = stripHtml(description).length > 0;

  function leave(back: () => void) {
    if (!title.trim() && !hasDescription && !imageUrl && productIds.length === 0) {
      back();
      return;
    }
    pendingBack.current = back;
    setDiscardOpen(true);
  }

  const shown = productIds.map((pid) => rows[pid]).filter((r): r is ProductRow => !!r);

  async function handleApplyProducts(nextIds: string[]) {
    setProductsSheetOpen(false);
    setProductIds(nextIds);
    const unknown = nextIds.filter((pid) => !rows[pid]);
    if (unknown.length === 0) return;
    const found = await loadProductRows(unknown);
    setRows((r) => ({ ...r, ...Object.fromEntries(found.map((p) => [p.id, p])) }));
  }
  // Reached from the new-product OR the edit-product form's Collections
  // picker — return to whichever one stashed a draft (with it intact) instead
  // of the products list, both on save and on cancel, so the in-progress
  // listing isn't lost. peekPendingProductDraftId (not takeProductDraft) is
  // deliberate: only the destination page should consume the draft, this is
  // just reading where "destination" is.
  const editingProductId = peekPendingProductDraftId();
  const returnTo = hasPendingProductDraft()
    ? editingProductId
      ? `/store/products/${editingProductId}`
      : "/store/products/new"
    : "/store/collections";

  async function handleSave(confirmed?: "draft" | "active") {
    if (!storeId) {
      setError("No store found on this account");
      return;
    }
    if (!title.trim()) {
      setError("Title is required");
      return;
    }

    // Same reasoning as the product form: a still-uploading photo's field
    // currently holds an object-URL preview (see MediaSection's
    // background-upload use), and saving now would write that blob: url
    // straight into the database instead of the real one.
    if (hasPendingUploads()) {
      setError("Wait for your photos to finish uploading before saving");
      return;
    }
    // Backstop for hasPendingUploads() above: that only reports uploads
    // still IN FLIGHT, so a photo whose upload already failed (or that was
    // dismissed from the toast) has fallen out of it entirely, while its
    // object-URL preview is still sitting in imageUrl/additionalImageUrls --
    // saving now would write that dead blob: url straight into the row,
    // permanently broken for every buyer and every other device.
    if (imageUrl.startsWith("blob:") || additionalImageUrls.some((u) => u.startsWith("blob:"))) {
      setError("One of your photos didn't finish uploading — remove and re-add it");
      return;
    }

    if (!confirmed && status === "draft") {
      setDraftWarningOpen(true);
      return;
    }
    const finalStatus = confirmed ?? status;

    setSaving(true);
    setError("");

    // A retry after the product-attach step below failed skips straight to
    // that step instead of re-inserting the collection -- same title twice
    // would otherwise create a duplicate. Still writes an update on a retry
    // (not a bare skip) so any edit made between the failed attempt and
    // tapping Save again -- fixing a typo, swapping the cover photo -- isn't
    // silently dropped just because the row already exists.
    let collectionId = createdCollectionId;
    const collectionFields = {
      title: title.trim(),
      status: finalStatus,
      description: description.trim() || null,
      image_url: imageUrl.trim() || null,
      additional_image_urls: additionalImageUrls.length > 0 ? additionalImageUrls : null,
    };
    if (!collectionId) {
      const { data: created, error: insertErr } = await supabase
        .from("collections")
        .insert({ store_id: storeId, ...collectionFields })
        .select("id")
        .single();

      if (insertErr || !created) {
        setError(insertErr?.message ?? "Failed to create collection");
        setSaving(false);
        return;
      }
      collectionId = created.id;
      setCreatedCollectionId(created.id);
    } else {
      // .select() so a zero-row match (same PostgREST "success on zero rows"
      // trap fixed for deleteProducts) surfaces instead of silently no-op'ing.
      const { data: updated, error: updateErr } = await supabase
        .from("collections")
        .update(collectionFields)
        .eq("id", collectionId)
        .select("id");
      if (updateErr || !updated || updated.length === 0) {
        setError(updateErr?.message ?? "Couldn't save — the collection may have been deleted");
        setSaving(false);
        return;
      }
    }

    // Replace (delete-then-insert), not append -- makes this idempotent on a
    // retry after a dropped connection (re-inserting the same links would
    // duplicate-key-fail or double them, and the seller could also have
    // deselected a product since the failed attempt, which an append-only
    // insert would never detach).
    const { error: unlinkErr } = await supabase
      .from("product_collections")
      .delete()
      .eq("collection_id", collectionId);
    if (unlinkErr) {
      setError(
        "Collection created, but couldn't update the selected products — tap Save to retry.",
      );
      setSaving(false);
      return;
    }
    if (productIds.length > 0) {
      const { error: linkErr } = await supabase
        .from("product_collections")
        .insert(productIds.map((product_id) => ({ product_id, collection_id: collectionId })));
      if (linkErr) {
        // The collection itself is real at this point -- surfacing the
        // error and staying (rather than navigating away as if nothing was
        // wrong) is what lets the seller retry just this step instead of
        // walking away thinking their product picks were saved when the
        // collection is actually still empty.
        setError("Collection created, but couldn't add the selected products — tap Save to retry.");
        setSaving(false);
        return;
      }
    }

    // Both destinations restore collectionIds off the stashed draft, then
    // append this one before rendering — same handoff either way.
    if (hasPendingProductDraft()) {
      setPendingNewCollectionId(collectionId);
    }

    navigate({ to: returnTo });
  }

  return (
    <div className="min-h-dvh bg-sd-surface pb-10">
      <div className="sticky top-14 z-20 bg-sd-surface/95 backdrop-blur border-b border-sd-line px-4 h-14 flex items-center justify-between">
        {/* returnTo, not the hierarchy: this form is opened both from the
            collections list and from inside a product form. */}
        <BackButton
          icon="chevron"
          size={18}
          label="Cancel"
          ariaLabel="Cancel"
          to={pathTarget(returnTo)}
          className="text-sm text-sd-ink-muted flex items-center gap-0.5 -ml-1"
          onIntercept={leave}
        />
        <DiscardChangesDialog
          open={discardOpen}
          description="This collection won't be saved."
          onKeepEditing={() => setDiscardOpen(false)}
          onDiscard={() => {
            setDiscardOpen(false);
            pendingBack.current?.();
            pendingBack.current = null;
          }}
        />
        <span className="font-semibold text-[15px]">New Collection</span>
        <span className="w-6" />
      </div>
      {/* Desktop: the form in the outlined panel, under the sticky bar. */}
      <DesktopPanel narrow>
        {/* On a wide screen the photo card is a centred block rather than a
          full-width strip, the same as the product form. */}
        <div
          className={`mx-4 mt-4 rounded-2xl border border-sd-ink/25 bg-sd-surface overflow-hidden ${
            imageUrl ? "" : "md:h-[260px] md:flex md:flex-col md:justify-center"
          }`}
        >
          <MediaSection
            mainImageUrl={imageUrl}
            onChange={setImageUrl}
            additionalImageUrls={additionalImageUrls}
            onAdditionalChange={setAdditionalImageUrls}
            noDivider
          />
        </div>

        {/* The same cards, in the same order, as the edit page
            (store.collections_.$id.tsx). What only a new collection has --
            the description -- stays, in its own card under the name. */}
        <div className="mx-4 mt-4 rounded-2xl border border-sd-ink/25 bg-sd-surface px-4 py-4">
          <label htmlFor="collection-name" className="text-xs font-medium text-sd-ink-muted">
            Collection name
          </label>
          <input
            id="collection-name"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            maxLength={80}
            placeholder="e.g. Summer wears"
            className="mt-1 w-full bg-transparent text-[22px] font-semibold leading-tight text-sd-ink placeholder:text-sd-ink-faint outline-none"
          />
        </div>

        {/* The description in a card of its own, apart from the name. */}
        <div className="mx-4 mt-4 overflow-hidden rounded-2xl border border-sd-ink/25 bg-sd-surface">
          <button
            type="button"
            onClick={() => setDescriptionSheetOpen(true)}
            className="flex w-full items-center justify-between px-4 py-4 text-left"
          >
            <span className="flex items-center gap-3 text-[15px] text-sd-ink">
              {hasDescription ? (
                <Check size={18} className="text-sd-ink" />
              ) : (
                <Plus size={18} className="text-sd-ink-faint" />
              )}
              {hasDescription ? "Description" : "Add description"}
            </span>
            <ChevronRight size={16} className="shrink-0 text-sd-ink-faint" />
          </button>
        </div>

        <div className="px-4 pt-4">
          <StatusPicker label="Collection Status" value={status} onChange={setStatus} />
          {status === "draft" && (
            <p className="mt-2 text-[13px] text-sd-ink-faint">
              Inactive collections don't show on your storefront.
            </p>
          )}
        </div>

        <div className="mx-4 mt-4 overflow-hidden rounded-2xl border border-sd-ink/25 bg-sd-surface">
          <div className="flex items-center justify-between px-4 py-3.5">
            <p className="text-[15px] font-semibold text-sd-ink">
              Products
              {productIds.length > 0 && (
                <span className="ml-1.5 font-normal text-sd-ink-muted">{productIds.length}</span>
              )}
            </p>
            <button
              type="button"
              onClick={() => setProductsSheetOpen(true)}
              disabled={!storeId}
              className="flex items-center gap-1.5 rounded-full border border-sd-ink/25 px-3.5 py-2 text-[13px] font-medium text-sd-ink oak-motion-control active:scale-[0.97] disabled:opacity-40"
            >
              <Plus size={15} />
              Add products
            </button>
          </div>
          {shown.length === 0 ? (
            <div className="border-t border-sd-line py-10 text-center text-sm text-sd-ink-faint">
              No products in this collection yet.
            </div>
          ) : (
            <div className="divide-y divide-sd-line border-t border-sd-line animate-in fade-in duration-300">
              {shown.map((p) => (
                <div key={p.id} className="flex w-full items-center gap-3 px-4 py-3">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-sd-soft">
                    {p.main_image_url ? (
                      <img src={p.main_image_url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <ImageIcon size={16} className="text-sd-ink-faint" />
                    )}
                  </span>
                  <span className="truncate text-sm font-medium">{p.title ?? "Untitled"}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-4 pt-6">
          {error && (
            <p role="alert" className="mb-3 text-center text-sm text-sd-danger-ink">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || !storeId}
            className="mx-auto block w-full md:max-w-sm bg-sd-ink text-sd-bg text-sm font-semibold rounded-full py-3.5 disabled:opacity-50 oak-motion-control active:scale-[0.98]"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>

        {draftWarningOpen && (
          <DraftWarningDialog
            noun="collection"
            onPublish={() => {
              setDraftWarningOpen(false);
              setStatus("active");
              void handleSave("active");
            }}
            onKeepDraft={() => {
              setDraftWarningOpen(false);
              void handleSave("draft");
            }}
            onCancel={() => setDraftWarningOpen(false)}
          />
        )}

        {descriptionSheetOpen && (
          <DescriptionSheet
            value={description}
            placeholder="Describe your collection and try to answer questions you know your customers will ask."
            onSave={(html) => {
              setDescription(html);
              setDescriptionSheetOpen(false);
            }}
            onClose={() => setDescriptionSheetOpen(false)}
          />
        )}

        {productsSheetOpen && storeId && (
          <ProductsSheet
            storeId={storeId}
            selectedIds={productIds}
            onDone={(ids) => void handleApplyProducts(ids)}
            onClose={() => setProductsSheetOpen(false)}
            excludeId={editingProductId}
          />
        )}
      </DesktopPanel>
    </div>
  );
}

import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ListSkeleton } from "@/components/store/ListSkeleton";
import { useEffect, useRef, useState } from "react";
import { ImageIcon, MoreHorizontal, Plus } from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { useActiveStoreId } from "@/hooks/use-own-store";
import { useStoreHeader } from "@/hooks/use-store-header";
import { deleteCollection } from "@/lib/collections";
import {
  hasPendingProductDraft,
  peekPendingProductDraftId,
  setPendingNewCollectionId,
} from "@/lib/product-draft-handoff";
import { pathTarget } from "@/lib/nav-hierarchy";
import { ProductsSheet } from "@/components/product-form/ProductsSheet";
import { CollectionActionsSheet } from "@/components/product-form/CollectionActionsSheet";
import { StatusPicker } from "@/components/product-form/StatusPicker";
import { MediaSection } from "@/components/product-form/MediaSection";
import { DiscardChangesDialog } from "@/components/product-form/DiscardChangesDialog";
import { DesktopPanel } from "@/components/store/DesktopPanel";

export const Route = createFileRoute("/store/collections_/$id")({
  component: CollectionDetail,
});

type CollectionInfo = {
  id: string;
  title: string;
  image_url: string | null;
  additional_image_urls: string[] | null;
  status: string;
};

type ProductRow = {
  id: string;
  title: string | null;
  main_image_url: string | null;
};

/** What the seller is changing. Nothing reaches the database until Save:
 *  Back with changes asks before dropping them (the same as the product form),
 *  and Save writes the lot, then goes back. */
type Draft = {
  title: string;
  image_url: string | null;
  additional_image_urls: string[];
  status: "draft" | "active";
};

const statusOf = (c: { status: string }): "draft" | "active" =>
  c.status === "draft" ? "draft" : "active";

/** The cover first, then the storefront tile's slideshow. */
const photosOf = (c: { image_url: string | null; additional_image_urls: string[] | null }) =>
  [c.image_url, ...(c.additional_image_urls ?? [])].filter((u): u is string => !!u);

const sameSet = (a: string[], b: string[]) => {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((x) => set.has(x));
};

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

function CollectionDetail() {
  const navigate = useNavigate();
  const { id } = Route.useParams();
  const { storeId } = useActiveStoreId();
  const { setRightAction } = useStoreHeader();

  // What's saved: undefined = loading, null = not found.
  const [collection, setCollection] = useState<CollectionInfo | null | undefined>(undefined);
  const [savedIds, setSavedIds] = useState<string[] | null>(null);
  // What's on screen.
  const [draft, setDraft] = useState<Draft | null>(null);
  const [productIds, setProductIds] = useState<string[] | null>(null);
  // Every product row seen so far, to show the draft's list.
  const [rows, setRows] = useState<Record<string, ProductRow>>({});

  // Opened from a product form's Collections sheet (a stashed draft is
  // waiting): back returns there with the draft intact, not to the list.
  const editingProductId = peekPendingProductDraftId();
  const returnTo = hasPendingProductDraft()
    ? editingProductId
      ? `/store/products/${editingProductId}`
      : "/store/products/new"
    : "/store/collections";
  const [titleError, setTitleError] = useState("");
  const [photosError, setPhotosError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [productsSheetOpen, setProductsSheetOpen] = useState(false);
  // Deleting a collection is destructive (and can also delete its products) —
  // same "..." -> actions sheet -> explicit confirm pattern as the product
  // edit page, rather than a bare trash icon in this page's own header.
  const [actionsSheetOpen, setActionsSheetOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const pendingBack = useRef<(() => void) | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("collections")
        .select("id, title, image_url, additional_image_urls, status")
        .eq("id", id)
        .maybeSingle();
      if (cancelled) return;
      setCollection(data ?? null);
      if (data) {
        setDraft({
          title: data.title,
          image_url: data.image_url,
          additional_image_urls: data.additional_image_urls ?? [],
          status: statusOf(data),
        });
      }
    })();
    void (async () => {
      const { data: links } = await supabase
        .from("product_collections")
        .select("product_id")
        .eq("collection_id", id);
      const ids = (links ?? []).map((l) => l.product_id);
      const found = await loadProductRows(ids);
      if (cancelled) return;
      setRows(Object.fromEntries(found.map((r) => [r.id, r])));
      setSavedIds(ids);
      setProductIds(ids);
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    setRightAction(
      <button
        type="button"
        onClick={() => setActionsSheetOpen(true)}
        aria-label="Collection actions"
        className="p-1 -mr-1 text-sd-ink"
      >
        <MoreHorizontal size={20} />
      </button>,
    );
    return () => setRightAction(null);
  }, [setRightAction]);

  const photos = draft ? photosOf(draft) : [];
  const dirty =
    !!collection &&
    !!draft &&
    (draft.title.trim() !== collection.title ||
      photos.join("|") !== photosOf(collection).join("|") ||
      draft.status !== statusOf(collection) ||
      (productIds !== null && savedIds !== null && !sameSet(productIds, savedIds)));

  /** Writes what changed. False, with the reason on screen, if it couldn't. */
  async function persist(): Promise<boolean> {
    if (!collection || !draft || !storeId) return false;
    const title = draft.title.trim();
    if (!title) {
      setTitleError("Give the collection a name.");
      return false;
    }
    // A photo still uploading is a blob: preview; MediaSection swaps in the
    // real URL when it lands. Never save the preview.
    if (photos.some((u) => u.startsWith("blob:"))) {
      setPhotosError("A photo is still uploading. Give it a moment, then save.");
      return false;
    }
    setTitleError("");
    setPhotosError("");
    setSaveError("");

    const [cover, ...rest] = photos;
    const next = {
      title,
      image_url: cover ?? null,
      additional_image_urls: rest.length > 0 ? rest : null,
      status: draft.status,
    };
    const fieldsChanged =
      next.title !== collection.title ||
      photos.join("|") !== photosOf(collection).join("|") ||
      next.status !== statusOf(collection);
    if (fieldsChanged) {
      const { error } = await supabase
        .from("collections")
        .update(next)
        .eq("id", id)
        .eq("store_id", storeId);
      if (error) {
        setSaveError("Couldn't save your changes. Check your connection and try again.");
        return false;
      }
      setCollection({ ...collection, ...next });
    }

    if (productIds && savedIds) {
      const saved = new Set(savedIds);
      const wanted = new Set(productIds);
      const toAdd = productIds.filter((pid) => !saved.has(pid));
      const toRemove = savedIds.filter((pid) => !wanted.has(pid));
      if (toAdd.length > 0) {
        const { error } = await supabase
          .from("product_collections")
          .insert(toAdd.map((product_id) => ({ product_id, collection_id: id })));
        if (error) {
          setSaveError("Couldn't add the products. Check your connection and try again.");
          return false;
        }
        setSavedIds((ids) => [...(ids ?? []), ...toAdd]);
      }
      if (toRemove.length > 0) {
        const { error } = await supabase
          .from("product_collections")
          .delete()
          .eq("collection_id", id)
          .in("product_id", toRemove);
        if (error) {
          setSaveError("Couldn't remove the products. Check your connection and try again.");
          return false;
        }
      }
      setSavedIds(productIds);
    }
    return true;
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    const ok = await persist();
    if (!ok) {
      setSaving(false);
      return;
    }
    navigate({ to: returnTo });
  }

  // Back (button or edge swipe) with changes asks first.
  function leave(back: () => void) {
    if (!dirty) {
      back();
      return;
    }
    pendingBack.current = back;
    setDiscardOpen(true);
  }

  async function handleApplyProducts(nextIds: string[]) {
    setProductsSheetOpen(false);
    setProductIds(nextIds);
    const unknown = nextIds.filter((pid) => !rows[pid]);
    if (unknown.length === 0) return;
    const found = await loadProductRows(unknown);
    setRows((r) => ({ ...r, ...Object.fromEntries(found.map((p) => [p.id, p])) }));
  }

  // Making a new product for this collection leaves the page, and the new
  // product joins the collection when it's saved. What was changed here is
  // kept as Save would keep it, rather than lost on the way.
  async function handleCreateProduct() {
    if (dirty && !(await persist())) {
      setProductsSheetOpen(false);
      return;
    }
    setPendingNewCollectionId(id);
    navigate({ to: "/store/products/new" });
  }

  async function handleDelete(withProducts: boolean) {
    const { error } = await deleteCollection(id, withProducts);
    if (error) throw new Error(error);
    navigate({ to: returnTo });
  }

  if (collection === undefined) return <ListSkeleton />;
  if (collection === null || !draft)
    return <div className="px-4 py-8 text-sm text-sd-ink-faint">Collection not found.</div>;

  const shown = productIds?.map((pid) => rows[pid]).filter((r): r is ProductRow => !!r) ?? null;

  return (
    <div className="min-h-dvh bg-sd-surface pb-10">
      <div className="sticky top-14 z-20 bg-sd-surface/95 backdrop-blur border-b border-sd-line px-4 h-14 flex items-center justify-between">
        <BackButton
          icon="chevron"
          size={18}
          label={returnTo === "/store/collections" ? "Collections" : "Back"}
          to={pathTarget(returnTo)}
          className="text-sm text-sd-ink-muted flex items-center gap-0.5 -ml-1"
          onIntercept={leave}
        />
        <DiscardChangesDialog
          open={discardOpen}
          description="Your changes to this collection won't be saved."
          onKeepEditing={() => setDiscardOpen(false)}
          onDiscard={() => {
            setDiscardOpen(false);
            pendingBack.current?.();
            pendingBack.current = null;
          }}
        />
        <span className="font-semibold text-[15px] truncate max-w-[45%]">
          {draft.title.trim() || collection.title}
        </span>
        <span className="w-6" />
      </div>
      {/* Desktop: the form in the outlined panel, under the sticky bar. */}
      <DesktopPanel narrow>
        {/* On a wide screen the photo card is a centred block rather than a
          full-width strip, the same as the product form. */}
        <div
          className={`mx-4 mt-4 overflow-hidden rounded-2xl border border-sd-ink/25 bg-sd-surface ${
            draft.image_url ? "" : "md:h-[260px] md:flex md:flex-col md:justify-center"
          }`}
        >
          <MediaSection
            mainImageUrl={draft.image_url ?? ""}
            onChange={(url) => setDraft((d) => (d ? { ...d, image_url: url || null } : d))}
            additionalImageUrls={draft.additional_image_urls}
            onAdditionalChange={(urls) =>
              setDraft((d) => (d ? { ...d, additional_image_urls: urls } : d))
            }
            noDivider
          />
        </div>
        {photosError && <p className="mx-4 mt-2 text-sm text-sd-danger-ink">{photosError}</p>}

        {/* The name, in its own card like the new-collection form. */}
        <div className="mx-4 mt-4 rounded-2xl border border-sd-ink/25 bg-sd-surface px-4 py-4">
          <label htmlFor="collection-name" className="text-xs font-medium text-sd-ink-muted">
            Collection name
          </label>
          <input
            id="collection-name"
            value={draft.title}
            onChange={(e) => {
              const title = e.target.value;
              setDraft((d) => (d ? { ...d, title } : d));
              if (titleError && title.trim()) setTitleError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            maxLength={80}
            className="mt-1 w-full bg-transparent text-[22px] font-semibold leading-tight text-sd-ink outline-none"
          />
        </div>
        {titleError && <p className="mx-4 mt-2 text-sm text-sd-danger-ink">{titleError}</p>}

        <div className="px-4 pt-4">
          <StatusPicker
            label="Collection Status"
            value={draft.status}
            onChange={(status) => setDraft((d) => (d ? { ...d, status } : d))}
          />
          {draft.status === "draft" && (
            <p className="mt-2 text-[13px] text-sd-ink-faint">
              Inactive collections don't show on your storefront.
            </p>
          )}
        </div>

        {/* The products in it: a titled card, rows split by lines, with a compact
          Add button in its header instead of a full-width bar. */}
        <div className="mx-4 mt-4 overflow-hidden rounded-2xl border border-sd-ink/25 bg-sd-surface">
          <div className="flex items-center justify-between px-4 py-3.5">
            <p className="text-[15px] font-semibold text-sd-ink">
              Products
              {shown && shown.length > 0 && (
                <span className="ml-1.5 font-normal text-sd-ink-muted">{shown.length}</span>
              )}
            </p>
            {/* Not until the saved list is in: a picker opened on an empty
              list would drop every product already in the collection. */}
            <button
              type="button"
              onClick={() => setProductsSheetOpen(true)}
              disabled={productIds === null}
              className="flex items-center gap-1.5 rounded-full border border-sd-ink/25 px-3.5 py-2 text-[13px] font-medium text-sd-ink oak-motion-control active:scale-[0.97] disabled:opacity-40"
            >
              <Plus size={15} />
              Add products
            </button>
          </div>
          {shown === null ? (
            <ListSkeleton rows={3} />
          ) : shown.length === 0 ? (
            <div className="border-t border-sd-line py-10 text-center text-sm text-sd-ink-faint animate-in fade-in duration-300">
              No products in this collection yet.
            </div>
          ) : (
            <div className="divide-y divide-sd-line border-t border-sd-line animate-in fade-in duration-300">
              {shown.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => navigate({ to: "/store/products/$id", params: { id: p.id } })}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-sd-soft"
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-sd-soft">
                    {p.main_image_url ? (
                      <img src={p.main_image_url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <ImageIcon size={16} className="text-sd-ink-faint" />
                    )}
                  </span>
                  <span className="truncate text-sm font-medium">{p.title ?? "Untitled"}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="px-4 pt-6">
          {saveError && (
            <p role="alert" className="mb-3 text-center text-sm text-sd-danger-ink">
              {saveError}
            </p>
          )}
          {dirty && !saveError && (
            <p className="mb-3 text-center text-[13px] text-sd-ink-muted">
              Changes are saved when you tap Save.
            </p>
          )}
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="mx-auto block w-full md:max-w-sm bg-sd-ink text-sd-bg text-sm font-semibold rounded-full py-3.5 disabled:opacity-50 oak-motion-control active:scale-[0.98]"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>

        {productsSheetOpen && storeId && (
          <ProductsSheet
            storeId={storeId}
            selectedIds={productIds ?? []}
            onDone={(ids) => void handleApplyProducts(ids)}
            onClose={() => setProductsSheetOpen(false)}
            onCreateNew={() => void handleCreateProduct()}
          />
        )}

        {actionsSheetOpen && (
          <CollectionActionsSheet
            productCount={savedIds?.length ?? 0}
            onClose={() => setActionsSheetOpen(false)}
            onDeleteOnly={() => handleDelete(false)}
            onDeleteWithProducts={() => handleDelete(true)}
          />
        )}
      </DesktopPanel>
    </div>
  );
}

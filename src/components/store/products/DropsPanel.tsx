import { useNavigate } from "@tanstack/react-router";
import { ListSkeleton } from "@/components/store/ListSkeleton";
import { useEffect, useState } from "react";
import { Search, Plus, ImageIcon, Check, Trash2, X } from "lucide-react";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { useActiveStoreId } from "@/hooks/use-own-store";
import { useLongPress } from "@/hooks/use-long-press";
import { deleteDrop, dropStatusLabel } from "@/lib/drops";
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

type DropRow = {
  id: string;
  title: string;
  cover_image_url: string | null;
  starts_at: string | null;
  ends_at: string | null;
  collectionCount: number;
  productCount: number;
};

export function DropsPanel() {
  const navigate = useNavigate();
  const { storeId, loading: storeLoading } = useActiveStoreId();
  const [drops, setDrops] = useState<DropRow[] | null>(null);
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const selectMode = selectedIds.size > 0;
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    if (!storeId) return;
    let cancelled = false;
    (async () => {
      const { data: rows } = await supabase
        .from("drops")
        .select(
          "id, title, cover_image_url, starts_at, ends_at, drop_collections(count), drop_products(count)",
        )
        .eq("store_id", storeId)
        .order("created_at", { ascending: false });
      if (cancelled) return;
      setDrops(
        (rows ?? []).map(({ drop_collections, drop_products, ...r }) => ({
          ...r,
          collectionCount: drop_collections?.[0]?.count ?? 0,
          productCount: drop_products?.[0]?.count ?? 0,
        })),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  function toggleSelected(id: string) {
    setDeleteError("");
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleBulkDelete() {
    if (!storeId) return;
    setConfirmDeleteOpen(false);
    setDeleting(true);
    setDeleteError("");
    const { error } = await deleteDrop([...selectedIds], storeId);
    setDeleting(false);
    if (error) {
      setDeleteError("Couldn't delete: " + error);
      return;
    }
    setDrops((prev) => (prev ?? []).filter((d) => !selectedIds.has(d.id)));
    setSelectedIds(new Set());
  }

  if (storeLoading) return <ListSkeleton />;
  if (!storeId)
    return (
      <div className="px-4 py-8 text-sm text-sd-ink-faint">No store found on this account.</div>
    );

  const hasDrops = drops !== null && drops.length > 0;
  // The whole list is already loaded, so search filters it here.
  const needle = search.trim().toLowerCase();
  const shown = (drops ?? []).filter((d) => !needle || d.title.toLowerCase().includes(needle));

  return (
    <div>
      {/* Only once there's something to add TO -- see CollectionsPanel for the
          same call: a corner button that does exactly what the empty
          state's own centred button already does is one control too many. */}
      {hasDrops && (
        <div className="flex items-center gap-2 mb-4">
          {/* Search to the left of +, the same row as on Products. */}
          <div className="flex-1 min-w-0 flex h-11 items-center gap-2 rounded-full bg-sd-soft px-4">
            <Search size={17} className="text-sd-ink-faint shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search drops"
              className="w-full min-w-0 bg-transparent text-base outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => navigate({ to: "/store/drops/new" })}
            aria-label="Create drop"
            className="oak-tap grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sd-ink text-sd-bg oak-motion-control active:scale-90"
          >
            <Plus size={18} />
          </button>
        </div>
      )}

      {drops !== null && drops.length === 0 && (
        <p className="text-[14px] leading-relaxed text-sd-ink-faint text-center mb-4 animate-in fade-in duration-300">
          Group collections and products into a drop, with a start and end time if you want one.
        </p>
      )}

      {drops === null ? (
        <ListSkeleton />
      ) : drops.length === 0 ? (
        <div className="flex flex-col items-center gap-4 py-12 animate-in fade-in duration-300">
          <p className="text-[15px] text-sd-ink-faint text-center">No drops yet.</p>
          <button
            type="button"
            onClick={() => navigate({ to: "/store/drops/new" })}
            className="oak-tap h-12 rounded-full bg-sd-ink px-6 text-[15px] font-semibold text-sd-bg oak-motion-control active:scale-[0.98]"
          >
            Create drop
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 animate-in fade-in duration-300">
          {shown.length === 0 && (
            <p className="text-[15px] text-sd-ink-faint text-center py-12">
              No drops match “{search.trim()}”.
            </p>
          )}
          {shown.map((d) => (
            <DropListRow
              key={d.id}
              drop={d}
              selectMode={selectMode}
              selected={selectedIds.has(d.id)}
              onLongPress={() => toggleSelected(d.id)}
              onTap={() =>
                selectMode
                  ? toggleSelected(d.id)
                  : navigate({ to: "/store/drops/$id", params: { id: d.id } })
              }
            />
          ))}
        </div>
      )}

      {selectMode && (
        <div className="fixed bottom-0 inset-x-0 z-40 bg-sd-surface border-t border-sd-line pb-[env(safe-area-inset-bottom)] flex flex-col animate-in fade-in slide-in-from-bottom-2 duration-200">
          {deleteError && (
            <p className="px-4 pt-2 text-[13px] text-sd-danger-ink animate-in fade-in slide-in-from-top-1 duration-200">
              {deleteError}
            </p>
          )}
          <div className="px-3 py-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                setSelectedIds(new Set());
                setDeleteError("");
              }}
              aria-label="Cancel selection"
              className="oak-tap grid h-11 w-11 place-items-center rounded-full oak-motion-control active:scale-90"
            >
              <X size={18} className="text-sd-ink-muted" />
            </button>
            <span className="text-[15px] font-medium text-sd-ink">{selectedIds.size} selected</span>
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deleting}
              aria-label="Delete selected"
              className="oak-tap grid h-11 w-11 place-items-center rounded-full text-sd-danger-ink disabled:opacity-50 oak-motion-control active:scale-90"
            >
              <Trash2 size={18} />
            </button>
          </div>
        </div>
      )}

      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent className="max-w-[92vw] rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {selectedIds.size} drop{selectedIds.size === 1 ? "" : "s"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              The products in them are kept — only the drop itself is removed. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-full">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleBulkDelete}
              className="bg-sd-ink text-sd-bg rounded-full"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function DropListRow({
  drop: d,
  selectMode,
  selected,
  onLongPress,
  onTap,
}: {
  drop: DropRow;
  selectMode: boolean;
  selected: boolean;
  onLongPress: () => void;
  onTap: () => void;
}) {
  const longPress = useLongPress(onLongPress, { onTap });
  return (
    <button
      type="button"
      {...longPress}
      style={{ WebkitTouchCallout: "none" }}
      className="oak-tap w-full flex items-center gap-3 border border-sd-line rounded-2xl p-3.5 text-left select-none oak-motion-control active:scale-[0.99]"
    >
      {selectMode && (
        <span
          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors duration-150 ${
            selected ? "bg-sd-ink border-sd-ink" : "border-sd-line bg-sd-surface"
          }`}
        >
          {selected && <Check size={13} className="text-sd-bg oak-motion-pop" />}
        </span>
      )}
      <div className="w-12 h-12 rounded-xl bg-sd-soft flex items-center justify-center overflow-hidden shrink-0">
        {d.cover_image_url ? (
          <img src={d.cover_image_url} alt="" className="w-full h-full object-cover" />
        ) : (
          <ImageIcon size={18} className="text-sd-ink-faint" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-[15px] font-semibold tracking-[-0.01em] truncate">{d.title}</p>
        <p className="text-[13px] text-sd-ink-faint truncate">
          {[
            d.collectionCount &&
              `${d.collectionCount} collection${d.collectionCount === 1 ? "" : "s"}`,
            d.productCount && `${d.productCount} product${d.productCount === 1 ? "" : "s"}`,
          ]
            .filter(Boolean)
            .join(" · ") || "Empty"}
        </p>
      </div>
      <span className="text-[12px] font-medium px-2.5 py-1.5 rounded-full bg-sd-soft text-sd-ink-muted tabular-nums shrink-0">
        {dropStatusLabel(d.starts_at, d.ends_at)}
      </span>
    </button>
  );
}

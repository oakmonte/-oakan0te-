import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { toast } from "sonner";
import { LocationSheet } from "@/components/store/LocationSheet";
import { locationColumns, type StoreLocationValues } from "@/lib/store-location";
import {
  hasPendingProductDraft,
  peekPendingProductDraftId,
  setPendingNewLocationId,
} from "@/lib/product-draft-handoff";
import { useActiveStoreId } from "@/hooks/use-own-store";
import { Spinner } from "@/components/spinner";

export const Route = createFileRoute("/store/locations_/new")({
  component: NewLocation,
});

function NewLocation() {
  const navigate = useNavigate();
  const { storeId, loading: storeLoading } = useActiveStoreId();

  // Reached from the product form's Inventory sheet ("Add pickup location")
  // as well as directly from Pickup locations on the store home — same
  // return-to-caller pattern as store.collections_.new.tsx.
  const editingProductId = peekPendingProductDraftId();
  const returnTo = hasPendingProductDraft()
    ? editingProductId
      ? `/store/products/${editingProductId}`
      : "/store/products/new"
    : "/store";

  async function handleSave(values: StoreLocationValues) {
    if (!storeId) return;
    const { data: created, error } = await supabase
      .from("store_locations")
      .insert(locationColumns(storeId, values))
      .select("id")
      .single();
    if (error || !created) {
      console.error("NewLocation: failed to create location", error);
      toast.error("Couldn't save this location. Try again.");
      return;
    }
    if (hasPendingProductDraft()) {
      setPendingNewLocationId(created.id);
    }
    navigate({ to: returnTo });
  }

  if (storeLoading) {
    return (
      <div className="min-h-dvh bg-sd-surface flex items-center justify-center">
        <Spinner className="text-sd-ink-faint" />
      </div>
    );
  }

  return (
    <LocationSheet
      storeId={storeId ?? ""}
      initial={null}
      onSave={handleSave}
      onClose={() => navigate({ to: returnTo })}
    />
  );
}

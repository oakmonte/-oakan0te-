import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { Loader2, Check, Share2, X } from "lucide-react";
import {
  subscribeProductSave,
  getProductSaveSnapshot,
  retryProductSave,
  dismissProductSave,
} from "@/lib/product-save";
import type { ProductSaveState } from "@/lib/product-save";
import { GLASS_RIM, glassDark } from "@/lib/liquid-glass";

// Only a seller who taps Share loads it; this toast is mounted on every page.
const ShareProductSheet = lazy(() =>
  import("@/components/store/products/ShareProductSheet").then((m) => ({
    default: m.ShareProductSheet,
  })),
);

type Live = NonNullable<Extract<ProductSaveState, { status: "success" }>["live"]>;

/** Mounted once in __root.tsx so it survives navigating away from the
 *  product form — the save it's reporting on keeps running in the
 *  background regardless of what route the seller is on. See product-save.ts. */
export function ProductSaveToast() {
  const state = useSyncExternalStore(subscribeProductSave, getProductSaveSnapshot, () => null);
  const [sharing, setSharing] = useState<Live | null>(null);
  if (sharing)
    return (
      <Suspense fallback={null}>
        <ShareProductSheet
          storeId={sharing.storeId}
          product={sharing}
          onClose={() => setSharing(null)}
        />
      </Suspense>
    );
  if (!state) return null;
  const live = state.status === "success" ? state.live : undefined;

  return (
    <div
      className={`oak-motion-fade fixed left-1/2 -translate-x-1/2 z-[70] flex items-center gap-2.5 rounded-full px-4 py-2.5 text-[13px] font-medium text-white max-w-[92vw] ${GLASS_RIM}`}
      style={{
        bottom: "calc(env(safe-area-inset-bottom) + 80px)",
        ...glassDark,
        // Denser than the base recipe: a toast has to be read at a glance
        // over whatever is behind it, including white screens.
        background: "rgba(24,26,30,0.78)",
      }}
    >
      {state.status === "saving" && (
        <>
          <Loader2 size={15} className="animate-spin shrink-0" />
          <span>Saving product…</span>
        </>
      )}
      {state.status === "success" && (
        <>
          <Check size={15} className="text-green-400 shrink-0" />
          <span className="whitespace-nowrap">{live ? "It's live" : "Product saved"}</span>
          {live && (
            <button
              type="button"
              onClick={() => {
                setSharing(live);
                dismissProductSave();
              }}
              className="-my-2.5 -mr-2 flex min-h-11 items-center gap-1.5 px-2 font-semibold whitespace-nowrap"
            >
              <Share2 size={14} />
              Share it
            </button>
          )}
        </>
      )}
      {state.status === "error" && (
        <>
          <span className="truncate">Couldn't save: {state.message}</span>
          <button
            type="button"
            onClick={retryProductSave}
            className="font-semibold underline underline-offset-2 shrink-0"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={dismissProductSave}
            aria-label="Dismiss"
            className="shrink-0"
          >
            <X size={14} />
          </button>
        </>
      )}
    </div>
  );
}

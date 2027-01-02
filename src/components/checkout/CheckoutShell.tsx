import type { CSSProperties, ReactNode } from "react";
import { usePaintChrome } from "@/lib/paint-chrome";
import { pageColors, useStoreGround } from "@/lib/store-ground";

/** The frame both checkout pages share, in the store's own colours: the back
 *  control and title pinned under the status bar, and a centred column for the
 *  steps. Everything inside paints with the page-* tokens set here. */
export function CheckoutShell({
  back,
  storeId,
  ground,
  children,
}: {
  back: ReactNode;
  /** Whose checkout this is, once known. */
  storeId?: string | null;
  /** The store's ground when it came with the page (a shared link). */
  ground?: string | null;
  children: ReactNode;
}) {
  const remembered = useStoreGround(storeId);
  const { bg, ink, bad } = pageColors(ground ?? remembered);
  usePaintChrome(bg);
  return (
    <div
      className="min-h-screen bg-page pb-[calc(env(safe-area-inset-bottom)+2rem)] text-page-ink"
      style={
        {
          "--page": bg,
          "--page-ink": ink,
          "--page-bad": bad,
          fontFamily: "'SF Pro', system-ui, sans-serif",
        } as CSSProperties
      }
    >
      <header className="flex items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+0.5rem)]">
        {back}
        <h1 className="text-[17px] font-semibold">Checkout</h1>
      </header>

      <div className="mx-auto max-w-[520px] px-4 pt-5">{children}</div>
    </div>
  );
}

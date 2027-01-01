import { type ReactNode } from "react";
import { MoreProducts } from "./MoreProducts";
import { PushPage } from "./PushPage";
import type { PreviewTile } from "./storefront-catalog";
import type { StorefrontLook } from "./storefront-look";
import { useProductPages } from "./use-product-pages";

/** Every product a store has on sale, whichever collection it's in: the page
 *  behind "See all products". */
export function AllProductsPage({
  storeId,
  look,
  onClose,
  renderTile,
}: {
  storeId: string;
  look: StorefrontLook;
  onClose: () => void;
  renderTile: (tile: PreviewTile) => ReactNode;
}) {
  const { products, total, hasMore, failed, loadingMore, loadMore, retry } =
    useProductPages(storeId);
  const grid = "grid grid-cols-2 gap-1.5 md:grid-cols-3 md:gap-4 lg:grid-cols-4";

  return (
    <PushPage label="All products" look={look} onClose={onClose}>
      {/* Clears the back button, which floats over the page. */}
      <div className="px-5 pb-2 pt-[calc(env(safe-area-inset-top)+80px)]">
        <h2 className="text-[30px] font-bold leading-[1.05] tracking-[-0.02em]">All products</h2>
        <p className="mt-1.5 text-[13px] font-medium" style={{ color: look.mutedColor }}>
          {products === null ? "\u00a0" : `${total} ${total === 1 ? "piece" : "pieces"}`}
        </p>
      </div>
      <div className="px-3 pb-[calc(env(safe-area-inset-bottom)+104px)] pt-3 md:pb-[calc(env(safe-area-inset-bottom)+32px)]">
        {products === null ? (
          failed ? (
            <div className="py-16 text-center">
              <p className="text-[14px]" style={{ color: look.mutedColor }}>
                Couldn't load the products.
              </p>
              <button
                type="button"
                onClick={retry}
                className="mt-3 h-11 rounded-xl border px-5 text-[15px] font-semibold"
                style={{ color: look.textColor, borderColor: look.mutedColor }}
              >
                Try again
              </button>
            </div>
          ) : (
            <div className={grid}>
              {Array.from({ length: 6 }, (_, i) => (
                <div
                  key={i}
                  className="aspect-[4/5] animate-pulse rounded-xl"
                  style={{ background: look.tileBg }}
                />
              ))}
            </div>
          )
        ) : (
          <>
            <div className={grid}>
              {products.map((tile) => (
                <div key={tile.id}>{renderTile(tile)}</div>
              ))}
            </div>
            {hasMore && (
              <MoreProducts
                color={look.textColor}
                borderColor={look.mutedColor}
                loading={loadingMore}
                failed={failed}
                onMore={loadMore}
              />
            )}
          </>
        )}
      </div>
    </PushPage>
  );
}

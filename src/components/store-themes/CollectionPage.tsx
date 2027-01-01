import { useEffect, useState, type ReactNode } from "react";
import { PushPage } from "./PushPage";
import { loadCollectionPage, type PreviewTile } from "./storefront-catalog";
import type { StorefrontLook } from "./storefront-look";

/** A storefront collection opened as its own page: its photos as a hero
 *  slideshow, its name and description, then every active product in it as
 *  the theme's own product tiles. Pushes in from the right over the
 *  storefront and back out the same way (or the phone's back gesture). */
export function CollectionPage({
  collection,
  look,
  onClose,
  renderTile,
}: {
  collection: PreviewTile;
  look: StorefrontLook;
  onClose: () => void;
  renderTile: (tile: PreviewTile) => ReactNode;
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadCollectionPage>> | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadCollectionPage(collection.id).then((d) => {
      if (!cancelled) setData(d);
    });
    return () => {
      cancelled = true;
    };
  }, [collection.id]);

  const products = data?.products ?? null;
  const count = products?.length ?? 0;
  const description = data?.description ? stripHtml(data.description) : "";

  return (
    <PushPage label={collection.title} look={look} onClose={onClose}>
      <Hero collection={collection} accent={look.accent} />

      <div className="px-5 pt-5 pb-2">
        <h2 className="text-[30px] font-bold leading-[1.05] tracking-[-0.02em]">
          {collection.title}
        </h2>
        <p className="mt-1.5 text-[13px] font-medium" style={{ color: look.mutedColor }}>
          {products === null ? " " : `${count} ${count === 1 ? "piece" : "pieces"}`}
        </p>
        {description && (
          <p className="mt-3 text-[14px] leading-relaxed" style={{ color: look.mutedColor }}>
            {description}
          </p>
        )}
      </div>

      <div className="px-3 pt-3 pb-[calc(env(safe-area-inset-bottom)+104px)] md:pb-[calc(env(safe-area-inset-bottom)+32px)]">
        {products === null ? (
          <div className="grid grid-cols-2 gap-1.5">
            {Array.from({ length: 4 }, (_, i) => (
              <div
                key={i}
                className="aspect-[4/5] animate-pulse rounded-xl"
                style={{ background: look.tileBg }}
              />
            ))}
          </div>
        ) : count === 0 ? (
          <p className="py-16 text-center text-[14px]" style={{ color: look.mutedColor }}>
            Nothing in this collection yet.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {products.map((tile, i) => (
              <div
                key={tile.id}
                className="animate-in fade-in slide-in-from-bottom-2 duration-300"
                // 40ms apart, capped so a big collection's last tile
                // isn't left waiting.
                style={{
                  animationDelay: `${Math.min(i, 7) * 40}ms`,
                  animationFillMode: "both",
                }}
              >
                {renderTile(tile)}
              </div>
            ))}
          </div>
        )}
      </div>
    </PushPage>
  );
}

function Hero({ collection, accent }: { collection: PreviewTile; accent: string }) {
  const [index, setIndex] = useState(0);
  const photos = collection.photos;
  return (
    // A contained card rather than a full-bleed photo: inset 12px like the
    // product grid below it, so the hero and the tiles share one edge.
    // isolate + the radius on this element keeps the rounded clip on iOS
    // while the slideshow inside scrolls.
    <div
      className="relative isolate mx-3 aspect-[4/5] overflow-hidden rounded-[22px]"
      style={{
        background: `${accent}22`,
        marginTop: "calc(env(safe-area-inset-top) + 12px)",
      }}
    >
      {photos.length > 0 && (
        <div
          className="flex h-full w-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          onScroll={(e) => {
            const el = e.currentTarget;
            const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
            setIndex((cur) => (cur === i ? cur : i));
          }}
        >
          {photos.map((p, i) => (
            <img
              key={`${p.url}-${i}`}
              src={p.url}
              alt=""
              draggable={false}
              loading={i < 2 ? "eager" : "lazy"}
              className="h-full w-full shrink-0 snap-center snap-always select-none object-cover"
              style={{ WebkitTouchCallout: "none" }}
            />
          ))}
        </div>
      )}
      {/* Fades the photo into the page, so the title below sits on the
          theme's own ground rather than ending on a hard edge. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/25 to-transparent" />
      {photos.length > 1 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
          {photos.map((_, i) => (
            <span
              key={i}
              className="h-1.5 w-1.5 rounded-full bg-white transition-opacity duration-200"
              style={{ opacity: i === index ? 1 : 0.45 }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

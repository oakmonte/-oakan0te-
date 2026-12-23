import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, CreditCard, Link2, Share2, ShoppingBag, X } from "lucide-react";
import { BLANK_IMAGE } from "@/lib/blank-image";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { withCheckout, withProduct } from "@/lib/product-link";
import { storefrontUrl } from "@/lib/store-host";

export type ShareableProduct = {
  id: string;
  title: string;
  price: number | null;
  image: string | null;
};

const LINKS = [
  {
    kind: "page",
    icon: ShoppingBag,
    label: "Product page",
    hint: "They see the photos and details first.",
  },
  {
    kind: "buy",
    icon: CreditCard,
    label: "Straight to checkout",
    hint: "They tap and pay, picking a size or colour there if it has any.",
  },
] as const;

/** A seller sharing one product anywhere outside Oakmonte: WhatsApp, a story's
 *  link sticker, a bio. Only for a live product -- a draft's link opens the
 *  store without it. */
export function ShareProductSheet({
  storeId,
  product,
  onClose,
}: {
  storeId: string;
  product: ShareableProduct;
  onClose: () => void;
}) {
  useOverlayHistory(true, onClose);
  const [kind, setKind] = useState<"page" | "buy">("page");
  const [storeUrl, setStoreUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("stores")
      .select("store_username, custom_domain")
      .eq("id", storeId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        if (!data) setFailed(true);
        else
          setStoreUrl(
            storefrontUrl(data.store_username, window.location.origin, data.custom_domain),
          );
      });
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  const url =
    storeUrl &&
    (kind === "buy" ? withCheckout(storeUrl, product.id) : withProduct(storeUrl, product.id));
  const price = product.price ? `₦${product.price.toLocaleString("en-NG")}` : null;
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Refused (an in-app browser): the link below can be selected by hand.
      setCopied(false);
    }
  }

  const action =
    "oak-tap flex h-12 flex-1 items-center justify-center gap-2 rounded-full border border-sd-line text-[15px] font-semibold text-sd-ink oak-motion-control active:scale-[0.98]";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Share ${product.title}`}
      className="fixed inset-0 z-[75] flex items-end justify-center font-normal"
    >
      <div
        className="absolute inset-0 bg-black/40 animate-in fade-in duration-200"
        onClick={onClose}
      />
      <div className="relative max-h-[90dvh] w-full overflow-y-auto rounded-t-[28px] bg-sd-surface p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] text-sd-ink animate-in fade-in slide-in-from-bottom-6 duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)] sm:mb-6 sm:max-w-[440px] sm:rounded-[28px]">
        <div className="mb-4 flex items-center gap-3">
          <img
            src={product.image ?? BLANK_IMAGE}
            alt=""
            className="h-12 w-12 shrink-0 rounded-xl bg-sd-soft object-cover"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[16px] font-semibold">{product.title}</p>
            {price && <p className="text-[13px] text-sd-ink-muted">{price}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="oak-tap grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sd-soft"
          >
            <X size={18} />
          </button>
        </div>

        <p className="mb-2 text-[13px] text-sd-ink-muted">Where should the link take people?</p>
        <div role="radiogroup" aria-label="Where the link goes" className="flex flex-col gap-2">
          {LINKS.map(({ kind: k, icon: Icon, label, hint }) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => {
                setKind(k);
                setCopied(false);
              }}
              className={`oak-tap flex items-center gap-3 rounded-2xl border-[1.5px] p-3.5 text-left ${
                kind === k ? "border-sd-ink" : "border-sd-line"
              }`}
            >
              <Icon size={20} className="shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">{label}</span>
                <span className="block text-[13px] text-sd-ink-muted">{hint}</span>
              </span>
              {kind === k && <Check size={18} className="shrink-0" />}
            </button>
          ))}
        </div>

        {failed ? (
          <p className="mt-4 text-[14px] text-sd-danger-ink">
            Couldn&apos;t get your store&apos;s link. Check your connection and open this again.
          </p>
        ) : (
          <>
            <p className="mt-4 select-all break-all rounded-xl bg-sd-soft px-3 py-2.5 text-[13px] text-sd-ink-muted">
              {url ?? "Getting your link…"}
            </p>
            {canShare && (
              <button
                type="button"
                disabled={!url}
                onClick={() => {
                  if (url) void navigator.share({ title: product.title, url }).catch(() => {});
                }}
                className="oak-tap mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-sd-accent text-[15px] font-semibold text-sd-on-accent oak-motion-control active:scale-[0.98] active:bg-sd-accent-pressed disabled:opacity-50"
              >
                <Share2 size={18} />
                Share
              </button>
            )}
            <div className="mt-3 flex gap-2">
              {url && (
                <a
                  className={action}
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `${[product.title, price].filter(Boolean).join(" · ")}\n${url}`,
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  WhatsApp
                </a>
              )}
              <button
                type="button"
                disabled={!url}
                onClick={() => void copy()}
                className={`${action} disabled:opacity-50`}
              >
                {copied ? <Check size={17} /> : <Link2 size={17} />}
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
            <p className="mt-3 text-center text-[13px] text-sd-ink-muted">
              On Instagram or Snapchat, copy it into your story&apos;s link sticker.
            </p>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, CreditCard, Download, Link2, Share2, ShoppingBag, X } from "lucide-react";
import { BLANK_IMAGE } from "@/lib/blank-image";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { isNativeApp } from "@/lib/native/platform";
import { isIOS } from "@/lib/platform";
import { shortProductUrl } from "@/lib/product-link";
import { drawProductPicture, pictureFileName, type PictureShape } from "@/lib/product-picture";
import { storefrontUrl } from "@/lib/store-host";

export type ShareableProduct = {
  id: string;
  title: string;
  price: number | null;
  image: string | null;
};

const LINKS = [
  {
    kind: "p",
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

/** What the picture is for, which decides its shape. */
const SHAPES: { shape: PictureShape; label: string }[] = [
  { shape: "card", label: "Chat" },
  { shape: "story", label: "Story" },
];

type Picture = { file: File; preview: string };

/** A seller sharing one product anywhere outside Oakmonte, as a picture with
 *  its price and link on it (any chat, a status, a story) or as a link. Only for a live product -- a draft's link opens the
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
  const [kind, setKind] = useState<"p" | "buy">("p");
  const [store, setStore] = useState<{ url: string; name: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [picture, setPicture] = useState<Picture | "drawing" | "failed">("drawing");
  const [note, setNote] = useState<string | null>(null);
  const [shape, setShape] = useState<PictureShape>("card");

  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("stores")
      .select("store_username, custom_domain, brand_name")
      .eq("id", storeId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        if (!data) setFailed(true);
        else
          setStore({
            url: storefrontUrl(data.store_username, window.location.origin, data.custom_domain),
            name: data.brand_name || data.store_username,
          });
      });
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  const url = store && shortProductUrl(store.url, product.id, kind);
  const price = product.price ? `₦${product.price.toLocaleString("en-NG")}` : null;
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  // Drawn before it's asked for: the share sheet only opens straight from a tap.
  const { title, image } = product;
  const storeName = store?.name;
  useEffect(() => {
    if (!url || !storeName || !image) return;
    let cancelled = false;
    let preview: string | null = null;
    setPicture("drawing");
    setNote(null);
    drawProductPicture(
      { title, price, storeName, link: url.replace(/^https?:\/\//, ""), photoUrl: image },
      shape,
    )
      .then((blob) => {
        if (cancelled) return;
        preview = URL.createObjectURL(blob);
        setPicture({
          file: new File([blob], pictureFileName(title, shape), { type: "image/jpeg" }),
          preview,
        });
      })
      .catch((err: unknown) => {
        console.error("product picture:", err);
        if (!cancelled) setPicture("failed");
      });
    return () => {
      cancelled = true;
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [url, storeName, title, price, image, shape]);

  const ready = typeof picture === "object" ? picture : null;
  const canSharePicture = canShare && !!ready && !!navigator.canShare?.({ files: [ready.file] });
  const message = [[title, price].filter(Boolean).join(" · "), url].join("\n");

  async function sharePicture() {
    if (!ready || !url) return;
    setNote(null);
    // An iPhone can hide apps that can't take words along with a picture
    // (Instagram), so there the picture goes alone and the link is copied, to
    // paste under it. Android passes the words on as the caption.
    const alone = isIOS();
    const copying = alone
      ? navigator.clipboard?.writeText(url).then(
          () => true,
          () => false,
        )
      : undefined;
    try {
      await navigator.share(
        alone ? { files: [ready.file] } : { files: [ready.file], text: message },
      );
    } catch {
      // Closing the share sheet lands here too; nothing to say.
    }
    if (await copying) setNote("The link is copied too, to paste under the picture.");
  }

  async function savePicture() {
    if (!ready) return;
    setNote(null);
    try {
      if (isNativeApp()) {
        const { saveFileToPhone } = await import("@/lib/native/save-file");
        if ((await saveFileToPhone(ready.file)) === "saved") setNote("Saved to your gallery.");
        return;
      }
      const a = document.createElement("a");
      a.href = ready.preview;
      a.download = ready.file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setNote("Saved to your downloads.");
    } catch {
      setNote("Couldn't save the picture. Try again.");
    }
  }
  // In a browser on an iPhone, saving is a choice inside the share sheet.
  const canSave = typeof navigator !== "undefined" && (isNativeApp() || !isIOS());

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
      aria-label={`Share ${title}`}
      className="fixed inset-0 z-[75] flex items-end justify-center font-normal"
    >
      <div
        className="absolute inset-0 bg-black/40 animate-in fade-in duration-200"
        onClick={onClose}
      />
      <div className="relative max-h-[90dvh] w-full overflow-y-auto rounded-t-[28px] bg-sd-surface p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] text-sd-ink animate-in fade-in slide-in-from-bottom-6 duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)] sm:mb-6 sm:max-w-[440px] sm:rounded-[28px]">
        <div className="mb-4 flex items-start gap-4">
          <PicturePreview picture={image ? picture : null} fallback={image} title={title} />
          <div className="flex min-w-0 flex-1 flex-col self-stretch">
            <p className="line-clamp-2 pr-12 text-[16px] font-semibold">{title}</p>
            {price && <p className="text-[14px] text-sd-ink-muted">{price}</p>}
            {image && (
              <div
                role="radiogroup"
                aria-label="What the picture is for"
                className="mt-3 flex rounded-full bg-sd-soft p-1"
              >
                {SHAPES.map((s) => (
                  <button
                    key={s.shape}
                    type="button"
                    role="radio"
                    aria-checked={shape === s.shape}
                    onClick={() => setShape(s.shape)}
                    className={`oak-tap h-9 flex-1 rounded-full text-[13px] font-semibold ${
                      shape === s.shape
                        ? "bg-sd-surface text-sd-ink shadow-sm"
                        : "text-sd-ink-muted"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}
            {image && (
              <div className="mt-auto flex flex-col gap-2 pt-3">
                {canSharePicture && (
                  <button
                    type="button"
                    onClick={() => void sharePicture()}
                    className="oak-tap flex h-12 w-full items-center justify-center gap-2 rounded-full bg-sd-accent text-[15px] font-semibold text-sd-on-accent oak-motion-control active:scale-[0.98] active:bg-sd-accent-pressed"
                  >
                    <Share2 size={18} />
                    Share picture
                  </button>
                )}
                {canSave && ready && (
                  <button
                    type="button"
                    onClick={() => void savePicture()}
                    className="oak-tap flex h-11 w-full items-center justify-center gap-2 rounded-full border border-sd-line text-[15px] font-semibold oak-motion-control active:scale-[0.98]"
                  >
                    <Download size={17} />
                    Save picture
                  </button>
                )}
                {!failed && picture === "drawing" && (
                  <p className="text-[13px] text-sd-ink-muted">Making your picture…</p>
                )}
                {picture === "failed" && (
                  <p className="text-[13px] text-sd-ink-muted">
                    Couldn&apos;t make the picture. The link below still works.
                  </p>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="oak-tap absolute right-4 top-4 grid h-11 w-11 place-items-center rounded-full bg-sd-soft"
          >
            <X size={18} />
          </button>
        </div>
        {note && (
          <p role="status" className="mb-4 text-[13px] text-sd-ink-muted">
            {note}
          </p>
        )}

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
            <div className="mt-3 flex gap-2">
              {canShare && (
                <button
                  type="button"
                  disabled={!url}
                  onClick={() => {
                    if (url) void navigator.share({ title, url }).catch(() => {});
                  }}
                  className={`${action} disabled:opacity-50`}
                >
                  <Share2 size={17} />
                  Link
                </button>
              )}
              {url && (
                <a
                  className={action}
                  href={`https://wa.me/?text=${encodeURIComponent(message)}`}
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
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="mt-3 text-center text-[13px] text-sd-ink-muted">
              {ready
                ? "On Instagram or Snapchat, choose Story above, share the picture, then paste the link in a link sticker."
                : "On Instagram or Snapchat, copy it into your story's link sticker."}
            </p>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** What will be sent, small. A photo that couldn't be drawn on shows as it is. */
function PicturePreview({
  picture,
  fallback,
  title,
}: {
  picture: Picture | "drawing" | "failed" | null;
  fallback: string | null;
  title: string;
}) {
  if (picture === "drawing") {
    return <div className="h-[196px] w-[128px] shrink-0 animate-pulse rounded-xl bg-sd-soft" />;
  }
  if (picture === "failed" || !picture) {
    return (
      <img
        src={fallback ?? BLANK_IMAGE}
        alt=""
        className="h-16 w-16 shrink-0 rounded-xl bg-sd-soft object-cover"
      />
    );
  }
  return (
    <img
      src={picture.preview}
      alt={`Picture of ${title} with its price and link`}
      className="w-[128px] shrink-0 rounded-xl shadow-md ring-1 ring-sd-line"
    />
  );
}

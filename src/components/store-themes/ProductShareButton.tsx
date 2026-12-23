import { useEffect, useRef, useState } from "react";
import { Check, Link2, Share2 } from "lucide-react";
import { shareableProductUrl } from "@/lib/product-link";

/** Share, on a product's page: the phone's own share sheet with the product's
 *  link. Where there isn't one (Instagram's and Facebook's in-app browsers,
 *  desktop Firefox) a small menu offers WhatsApp, Snapchat and copy. */
export function ProductShareButton({
  handle,
  productId,
  title,
}: {
  handle: string;
  productId: string;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const url = shareableProductUrl(handle, productId);

  function share() {
    if (typeof navigator.share !== "function") {
      setCopied(false);
      setFailed(false);
      setOpen((v) => !v);
      return;
    }
    navigator.share({ title, url }).catch((err: unknown) => {
      // Closing the share sheet rejects too; only a real refusal opens the menu.
      if ((err as Error)?.name !== "AbortError") setOpen(true);
    });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setOpen(false), 900);
    } catch {
      setFailed(true);
    }
  }

  const row =
    "flex min-h-11 w-full items-center gap-3 px-4 text-left text-[15px] font-medium active:bg-black/5";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={share}
        aria-label="Share this product"
        aria-expanded={open}
        className="grid h-10 w-10 place-items-center rounded-full bg-black/45 text-white"
      >
        <Share2 size={19} strokeWidth={2.2} />
      </button>
      {open && (
        <div className="absolute right-0 top-12 w-[230px] overflow-hidden rounded-2xl bg-white py-1.5 text-black shadow-2xl ring-1 ring-black/10">
          <a
            className={row}
            href={`https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
          >
            WhatsApp
          </a>
          <a
            className={row}
            href={`https://www.snapchat.com/share?link=${encodeURIComponent(url)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
          >
            Snapchat
          </a>
          <button type="button" className={row} onClick={() => void copy()}>
            {copied ? <Check size={17} /> : <Link2 size={17} />}
            {copied ? "Link copied" : "Copy link"}
          </button>
          {failed && (
            <input
              readOnly
              value={url}
              aria-label="Product link"
              onFocus={(e) => e.currentTarget.select()}
              className="mx-4 mb-2 w-[198px] rounded-lg border border-black/15 px-2 py-1.5 text-[16px]"
            />
          )}
        </div>
      )}
    </div>
  );
}

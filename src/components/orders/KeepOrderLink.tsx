import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** For a buyer with no account: this page's link is the only way back to their
 *  order and its delivery code. Many paid inside Instagram's or TikTok's own
 *  browser, which has no tabs to come back to and forgets once it's closed. */
export function KeepOrderLink({
  path,
  orderName,
  storeName,
}: {
  /** "/order/<id>?t=<token>", on this address. */
  path: string;
  orderName: string;
  storeName: string | null;
}) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const url = typeof window === "undefined" ? path : `${window.location.origin}${path}`;
  const text = `My order ${orderName}${storeName ? ` from ${storeName}` : ""}: ${url}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("yes");
      setTimeout(() => setCopied(null), 2500);
    } catch {
      // Some in-app browsers refuse: show the link to press and hold instead.
      setCopied("failed");
    }
  }

  return (
    <section className="rounded-[20px] border border-chat-border bg-chat-elevated p-4">
      <h2 className="text-[17px] font-semibold">Keep this link</h2>
      <p className="mt-1 text-[14px] leading-relaxed text-chat-muted">
        You bought this without an account, so this link is how you get back to your order and your
        delivery code. Send it to yourself, and nobody else.
      </p>
      <div className="mt-3 flex gap-2">
        <a
          href={`https://wa.me/?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noreferrer"
          className="flex h-11 flex-1 items-center justify-center rounded-full bg-chat-text text-[15px] font-semibold text-chat-inverse active:scale-[0.98]"
        >
          Save to WhatsApp
        </a>
        <button
          type="button"
          onClick={() => void copy()}
          className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full border border-chat-border text-[15px] font-semibold active:scale-[0.98]"
        >
          {copied === "yes" ? <Check size={16} /> : <Copy size={16} />}
          {copied === "yes" ? "Copied" : "Copy link"}
        </button>
      </div>
      {copied === "failed" && (
        <p className="mt-3 text-[13px] leading-relaxed text-chat-muted">
          This app won&apos;t let us copy. Press and hold to copy it yourself:{" "}
          <span className="select-all break-all text-chat-text">{url}</span>
        </p>
      )}
    </section>
  );
}

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, Loader2, Minus, Plus, Search } from "lucide-react";
import { COLOR_SWATCHES } from "@/lib/color-options";
import { authedFetch } from "@/lib/authed-fetch";
import { Sheet } from "./Sheet";

/** Mirrors PrivatePricePiece in api.store.private-prices.ts. */
type Piece = {
  productId: string;
  title: string;
  image: string | null;
  variants: { id: string; label: string | null; price: number | null; image: string | null }[];
};

/** Mirrors MAX_PRIVATE_PRICE_ITEMS there. */
const MAX_ITEMS = 10;
/** Mirrors MAX_PRIVATE_PRICE_QTY there. */
const MAX_QTY = 20;

type PieceChoice = { variantId: string; price: string; quantity: number };

// Colour names, any case, to their swatch.
const SWATCH = new Map(Object.entries(COLOR_SWATCHES).map(([k, v]) => [k.toLowerCase(), v]));

/** "Pewter / S": each part of an option's name, a colour with its swatch. */
function VariantName({ label }: { label: string | null }) {
  const parts = (label ?? "Default").split(" / ");
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-medium">
      {parts.map((part, i) => {
        const swatch = SWATCH.get(part.trim().toLowerCase());
        return (
          <span key={i} className="flex items-center gap-1.5">
            {i > 0 && <span className="text-chat-muted">·</span>}
            {swatch && (
              <span
                aria-hidden
                className="h-4 w-4 shrink-0 rounded-full border border-black/20"
                style={{ background: swatch }}
              />
            )}
            {part}
          </span>
        );
      })}
    </span>
  );
}

const naira = (n: number) => `₦${n.toLocaleString()}`;
const lowestPrice = (p: Piece) => {
  const prices = p.variants.map((v) => v.price).filter((n): n is number => n != null);
  return prices.length ? Math.min(...prices) : null;
};
const validPrice = (s: string) => {
  const n = Number(s);
  return s.trim() !== "" && Number.isFinite(n) && n >= 1;
};

/** The bag button beside + in a buyer's chat. The seller ticks one or more of
 *  their pieces, sets a price for each (and the option, where there are
 *  several), and sends them: each arrives as a card with a Buy button that
 *  only this buyer can use. The store's own prices don't change. The server
 *  checks the store, every piece and the chat. */
export function PrivatePriceSheet({
  open,
  onClose,
  storeId,
  conversationId,
  buyerName,
  onError,
}: {
  open: boolean;
  onClose: () => void;
  storeId: string;
  conversationId: string;
  buyerName: string;
  onError: (message: string) => void;
}) {
  const [pieces, setPieces] = useState<Piece[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  // Ticked pieces, in the order they were ticked.
  const [order, setOrder] = useState<string[]>([]);
  const [picks, setPicks] = useState<Record<string, PieceChoice>>({});
  const [step, setStep] = useState<"pick" | "price">("pick");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [limitHit, setLimitHit] = useState(false);

  // Fresh each time it opens.
  useEffect(() => {
    if (!open) return;
    setOrder([]);
    setPicks({});
    setStep("pick");
    setNote("");
    setQuery("");
    setLimitHit(false);
    setFailed(false);
    let cancelled = false;
    void authedFetch(`/api/store/private-prices?storeId=${encodeURIComponent(storeId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { pieces?: Piece[] };
        if (!cancelled) setPieces(body.pieces ?? []);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, storeId]);

  const byId = useMemo(() => new Map((pieces ?? []).map((p) => [p.productId, p])), [pieces]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (pieces ?? []).filter((p) => !q || p.title.toLowerCase().includes(q));
  }, [pieces, query]);
  const chosen = order.map((id) => byId.get(id)).filter((p): p is Piece => !!p);
  const ready = chosen.length > 0 && chosen.every((p) => validPrice(picks[p.productId]?.price));

  function toggle(p: Piece) {
    if (order.includes(p.productId)) {
      setOrder((o) => o.filter((id) => id !== p.productId));
      setLimitHit(false);
      return;
    }
    if (order.length >= MAX_ITEMS) {
      setLimitHit(true);
      return;
    }
    setOrder((o) => [...o, p.productId]);
    // Starts at the store price, ready to be changed.
    setPicks((all) =>
      all[p.productId]
        ? all
        : {
            ...all,
            [p.productId]: {
              variantId: p.variants[0].id,
              price: p.variants[0].price != null ? String(p.variants[0].price) : "",
              quantity: 1,
            },
          },
    );
  }

  function update(productId: string, patch: Partial<PieceChoice>) {
    if (patch.quantity !== undefined) {
      patch.quantity = Math.max(1, Math.min(MAX_QTY, patch.quantity));
    }
    setPicks((all) => ({ ...all, [productId]: { ...all[productId], ...patch } }));
  }

  async function send() {
    if (!ready) return;
    setSending(true);
    try {
      const res = await authedFetch("/api/store/private-prices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeId,
          conversationId,
          note: note.trim() || undefined,
          items: chosen.map((p) => ({
            productId: p.productId,
            variantId: picks[p.productId].variantId,
            price: Number(picks[p.productId].price),
            quantity: picks[p.productId].quantity,
          })),
        }),
      });
      const out = (await res.json().catch(() => ({}))) as { error?: string; failed?: number };
      if (!res.ok) throw new Error(out.error ?? "Couldn't send the prices.");
      if (out.failed) {
        onError(
          `${out.failed} of ${chosen.length} didn't send. Check the chat and send ${
            out.failed === 1 ? "it" : "them"
          } again.`,
        );
      }
      onClose();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  const primary =
    "flex h-12 w-full items-center justify-center rounded-full bg-chat-text text-[16px] font-semibold text-chat-inverse active:scale-[0.98] disabled:opacity-40";

  return (
    <Sheet
      open={open}
      onClose={onClose}
      tall
      title={step === "pick" ? "Send a private price" : "Set their prices"}
      action={
        step === "price" ? (
          <button
            type="button"
            onClick={() => setStep("pick")}
            aria-label="Back to your pieces"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-chat-text/[0.07] active:scale-95"
          >
            <ChevronLeft size={20} />
          </button>
        ) : undefined
      }
    >
      {step === "pick" ? (
        <div className="flex min-h-full flex-col">
          <p className="px-6 pb-3 text-center text-[13.5px] text-chat-muted">
            Tick one or more pieces. Only {buyerName} sees the prices you set; your store's prices
            stay the same for everyone else.
          </p>
          <label className="mx-4 mb-2 flex h-11 shrink-0 items-center gap-2 rounded-full bg-chat-soft px-4">
            <Search size={17} className="text-chat-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your pieces"
              aria-label="Search your pieces"
              // 16px: anything smaller makes iOS zoom the page on focus.
              className="min-w-0 flex-1 bg-transparent text-[16px] outline-none"
            />
          </label>

          <div className="flex-1">
            {failed && !pieces ? (
              <p className="px-6 pt-10 text-center text-[14.5px] text-chat-muted">
                Couldn't load your pieces. Close this and try again.
              </p>
            ) : !pieces ? (
              <div className="flex justify-center pt-10 text-chat-muted">
                <Loader2 className="animate-spin" />
              </div>
            ) : shown.length === 0 ? (
              <p className="px-6 pt-10 text-center text-[14.5px] text-chat-muted">
                {pieces.length === 0 ? "You have no live pieces yet." : "Nothing matches."}
              </p>
            ) : (
              <ul className="px-2 pb-2" aria-label="Your pieces">
                {shown.map((p) => {
                  const on = order.includes(p.productId);
                  const low = lowestPrice(p);
                  return (
                    <li key={p.productId}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        onClick={() => toggle(p)}
                        className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left active:bg-chat-text/[0.06]"
                      >
                        {p.image ? (
                          <img
                            src={p.image}
                            alt=""
                            loading="lazy"
                            className="h-14 w-14 shrink-0 rounded-xl object-cover"
                          />
                        ) : (
                          <span className="h-14 w-14 shrink-0 rounded-xl bg-chat-soft" />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-semibold">
                            {p.title}
                          </span>
                          <span className="block text-[13px] text-chat-muted">
                            {low != null ? naira(low) : "No price yet"}
                            {p.variants.length > 1 ? ` · ${p.variants.length} options` : ""}
                          </span>
                        </span>
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${
                            on
                              ? "border-chat-text bg-chat-text text-chat-inverse"
                              : "border-chat-border"
                          }`}
                          aria-hidden
                        >
                          {on && <Check size={14} strokeWidth={3} />}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="sticky bottom-0 bg-chat-bg px-4 pb-1 pt-2">
            {limitHit && (
              <p className="pb-2 text-center text-[13px] text-chat-muted">
                Up to {MAX_ITEMS} pieces at a time.
              </p>
            )}
            <button
              type="button"
              disabled={order.length === 0}
              onClick={() => setStep("price")}
              className={primary}
            >
              {order.length === 0
                ? "Tick a piece"
                : `Next · ${order.length} ${order.length === 1 ? "piece" : "pieces"}`}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex min-h-full flex-col">
          <ul className="flex flex-col gap-3 px-4 pt-1">
            {chosen.map((p) => {
              const pick = picks[p.productId];
              const variant = p.variants.find((v) => v.id === pick.variantId) ?? p.variants[0];
              const image = variant.image ?? p.image;
              return (
                <li key={p.productId} className="rounded-2xl border border-chat-border p-3">
                  <div className="flex items-center gap-3">
                    {image ? (
                      <img
                        src={image}
                        alt=""
                        className="h-14 w-14 shrink-0 rounded-xl object-cover"
                      />
                    ) : (
                      <span className="h-14 w-14 shrink-0 rounded-xl bg-chat-soft" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-semibold">{p.title}</p>
                      <p className="text-[13px] text-chat-muted">
                        {variant.price != null
                          ? `Store price ${naira(variant.price)}`
                          : "No store price"}
                      </p>
                    </div>
                  </div>

                  {/* One option per row, its colour shown as a swatch. */}
                  {p.variants.length > 1 && (
                    <div
                      className="mt-3 flex flex-col overflow-hidden rounded-xl border border-chat-border"
                      role="radiogroup"
                      aria-label={`${p.title} option`}
                    >
                      {p.variants.map((v, i) => {
                        const on = v.id === pick.variantId;
                        return (
                          <button
                            key={v.id}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            onClick={() => {
                              // Follow the option's own store price, unless the
                              // seller already typed one of theirs.
                              const typedOwn =
                                pick.price !== "" && Number(pick.price) !== variant.price;
                              update(p.productId, {
                                variantId: v.id,
                                ...(typedOwn || v.price == null ? {} : { price: String(v.price) }),
                              });
                            }}
                            className={`flex min-h-12 items-center gap-3 px-3.5 py-2.5 text-left transition-colors duration-150 ${
                              i > 0 ? "border-t border-chat-border" : ""
                            } ${on ? "bg-chat-text/[0.08]" : "active:bg-chat-text/[0.05]"}`}
                          >
                            <span
                              aria-hidden
                              className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${
                                on ? "border-chat-accent" : "border-chat-border"
                              }`}
                            >
                              {on && <span className="h-2.5 w-2.5 rounded-full bg-chat-accent" />}
                            </span>
                            <VariantName label={v.label} />
                            <span className="shrink-0 text-[13px] text-chat-muted tabular-nums">
                              {v.price != null ? naira(v.price) : ""}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Their price per piece, and how many pieces it's for. */}
                  <div className="mt-3 flex items-stretch gap-2">
                    <label className="flex h-16 min-w-0 flex-1 items-center gap-1.5 rounded-2xl bg-chat-soft px-4">
                      <span className="text-[20px] text-chat-muted">₦</span>
                      <input
                        inputMode="decimal"
                        value={pick.price}
                        onChange={(e) =>
                          update(p.productId, { price: e.target.value.replace(/[^0-9.]/g, "") })
                        }
                        placeholder="Their price"
                        aria-label={`Price for ${buyerName}: ${p.title}`}
                        className="min-w-0 flex-1 bg-transparent text-[22px] font-semibold tabular-nums outline-none placeholder:text-[17px] placeholder:font-normal"
                      />
                    </label>
                    <div
                      className="flex h-16 shrink-0 items-center rounded-2xl bg-chat-soft px-1"
                      aria-label="How many pieces"
                    >
                      <button
                        type="button"
                        onClick={() => update(p.productId, { quantity: pick.quantity - 1 })}
                        disabled={pick.quantity <= 1}
                        aria-label="One fewer piece"
                        className="grid h-12 w-10 place-items-center rounded-xl active:bg-chat-text/[0.08] disabled:opacity-30"
                      >
                        <Minus size={18} />
                      </button>
                      <span className="flex w-9 flex-col items-center leading-none">
                        <span className="text-[20px] font-semibold tabular-nums" aria-live="polite">
                          {pick.quantity}
                        </span>
                        <span className="mt-1 text-[10.5px] text-chat-muted">
                          {pick.quantity === 1 ? "piece" : "pieces"}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => update(p.productId, { quantity: pick.quantity + 1 })}
                        disabled={pick.quantity >= MAX_QTY}
                        aria-label="One more piece"
                        className="grid h-12 w-10 place-items-center rounded-xl active:bg-chat-text/[0.08] disabled:opacity-30"
                      >
                        <Plus size={18} />
                      </button>
                    </div>
                  </div>
                  {pick.quantity > 1 && validPrice(pick.price) && (
                    <p className="mt-2 px-1 text-[13px] text-chat-muted tabular-nums">
                      {pick.quantity} × {naira(Number(pick.price))} ={" "}
                      <span className="font-semibold text-chat-text">
                        {naira(Number(pick.price) * pick.quantity)}
                      </span>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>

          <label className="mx-4 mt-4 flex flex-col gap-1.5">
            <span className="text-[13.5px] font-medium text-chat-muted">Note (optional)</span>
            <input
              value={note}
              maxLength={300}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Since you're buying two"
              className="h-14 rounded-2xl bg-chat-soft px-4 text-[16px] outline-none"
            />
          </label>

          <div className="flex-1" />
          <div className="sticky bottom-0 bg-chat-bg px-4 pb-1 pt-4">
            <button
              type="button"
              disabled={!ready || sending}
              onClick={() => void send()}
              className={primary}
            >
              {sending ? (
                <Loader2 className="animate-spin" size={20} />
              ) : chosen.length === 1 ? (
                `Send to ${buyerName}`
              ) : (
                `Send ${chosen.length} prices to ${buyerName}`
              )}
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

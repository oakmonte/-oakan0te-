import { useContext, useEffect, useRef, useState, type CSSProperties } from "react";
import { OfferSheet } from "./OfferSheet";
import { normalizeOptionName } from "@/lib/necessities";
import { colorSwatchStyle } from "@/lib/color-options";
import { OFFERS_ENABLED } from "@/lib/features";
import { TrackedStoreContext, useStorefrontPage } from "./live-storefront";
import { track } from "@/lib/analytics";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
// ShieldCheck belongs to the buyer-protection note that is commented out below.
import { ChevronLeft, ShoppingBag } from "lucide-react";
import { PaperPlaneTilt } from "@/components/icons/phosphor";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { onOverlayEntry, useOverlayHistory } from "@/hooks/use-overlay-history";
import { useBagToast } from "@/components/cart/BagToast";
import { ReportContentButton } from "@/components/ReportContentButton";
import { addToCart, useCartCount } from "@/lib/cart";
import { MAX_LINE_QTY, stockCeiling, variantLabelOf } from "@/lib/order-lines";
import type { PreviewTile } from "./storefront-catalog";
import type { StorefrontLook } from "./storefront-look";
import { EnquirySheet } from "./EnquirySheet";
import { ProductShareButton } from "./ProductShareButton";
import { useStorefrontChat } from "@/lib/buyer-session";
import { useLockedBanner } from "@/components/LockedBanner";
import { dropLocks, type DropLock } from "@/lib/drop-lock";
import { formatCountdown } from "@/lib/drops";

const PUSH = "cubic-bezier(0.32, 0.72, 0, 1)";
const OPEN_MS = 380;
const CLOSE_MS = 260;

export type Variant = {
  id: string;
  price: number | null;
  compare_at_price: number | null;
  stock_qty: number | null;
  continue_selling_out_of_stock: boolean;
  option1_name: string | null;
  option2_name: string | null;
  option3_name: string | null;
  option1_value: string | null;
  option2_value: string | null;
  option3_value: string | null;
  main_image_url: string | null;
  additional_image_urls: string[] | null;
};

type ProductData = {
  title: string;
  description: string | null;
  variants: Variant[];
  storeId: string;
  store: { brand_name: string; logo_url: string | null; handle: string } | null;
  /** The owner's personal username, which /messages?to= resolves. */
  ownerUsername: string | null;
};

export async function loadProduct(productId: string): Promise<ProductData | null> {
  const { data, error } = await supabase
    .from("products")
    .select(
      "title, description_long, description_short, store_id, product_variants(id, price, compare_at_price, stock_qty, continue_selling_out_of_stock, option1_name, option2_name, option3_name, option1_value, option2_value, option3_value, main_image_url, additional_image_urls)",
    )
    .eq("id", productId)
    .eq("status", "active")
    .order("created_at", { referencedTable: "product_variants", ascending: true })
    .maybeSingle();
  if (error || !data) {
    if (error) console.error("product page", error);
    return null;
  }
  const { data: store } = await supabase
    .from("stores")
    .select("brand_name, logo_url, owner_id, store_username")
    .eq("id", data.store_id)
    .maybeSingle();
  const { data: owner } = store
    ? await supabase
        .from("profiles")
        .select("personal_username")
        .eq("id", store.owner_id)
        .maybeSingle()
    : { data: null };
  return {
    title: data.title ?? "Untitled",
    description: data.description_long?.trim() || data.description_short?.trim() || null,
    variants: (data.product_variants ?? []) as Variant[],
    storeId: data.store_id,
    store: store
      ? { brand_name: store.brand_name, logo_url: store.logo_url, handle: store.store_username }
      : null,
    ownerUsername: owner?.personal_username ?? null,
  };
}

/** A saved description as plain lines. The product form's editor stores rich
 *  text as HTML (<div style="text-align:right"><span ...>), which showed up on
 *  this page as literal tags. This page lists the description as bullet lines,
 *  so the HTML is read for its text only: line breaks (<br> and the end of a
 *  block) become line breaks and every tag is dropped. Reading textContent
 *  from an inert parsed document injects nothing into the page, so it needs no
 *  sanitiser. Plain-text descriptions written before the editor pass through. */
function descriptionLines(description: string): string[] {
  let text = description;
  if (/<[a-z!/]/i.test(description) && typeof DOMParser !== "undefined") {
    const withBreaks = description
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(div|p|li|ul|ol)>/gi, "$&\n");
    text = new DOMParser().parseFromString(withBreaks, "text/html").body.textContent ?? "";
  }
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);
}

const OPTION_SLOTS = [1, 2, 3] as const;
type OptionSlot = (typeof OPTION_SLOTS)[number];
const valueOf = (v: Variant, k: OptionSlot) => v[`option${k}_value`]?.trim() || null;

/** The product's options (Size, Colour, Material...) with each one's values,
 *  in the order the variants list them -- one row per option, each value
 *  once. The picker used to draw a chip per VARIANT labelled with its first
 *  option only, so three colours of an XS showed as XS, XS, XS. */
function optionsOf(variants: Variant[]) {
  return OPTION_SLOTS.flatMap((k) => {
    const values = [...new Set(variants.map((v) => valueOf(v, k)).filter((x): x is string => !!x))];
    if (values.length === 0) return [];
    const name = variants.find((v) => v[`option${k}_name`])?.[`option${k}_name`] ?? "Option";
    return [{ slot: k, name, values }];
  });
}

/** The variant to switch to when `value` is picked for option `k`: the one
 *  that keeps every other choice, else the closest in-stock match. */
function pickVariant(
  variants: Variant[],
  current: Variant | undefined,
  k: OptionSlot,
  value: string,
) {
  const withValue = variants.filter((v) => valueOf(v, k) === value);
  const keeps = (v: Variant) =>
    OPTION_SLOTS.filter((o) => o !== k).filter(
      (o) => current && valueOf(v, o) === valueOf(current, o),
    ).length;
  return [...withValue].sort(
    (a, b) => keeps(b) - keeps(a) || Number(inStock(b)) - Number(inStock(a)),
  )[0];
}

export function inStock(v: Variant) {
  return v.continue_selling_out_of_stock || (v.stock_qty ?? 0) > 0;
}

/** A storefront product opened as its own page: photos, name, size picker,
 *  price, the buy actions, the buyer-protection note, description and the
 *  seller. Pushes in from the right like CollectionPage. Buy Now goes to
 *  checkout and Add to Bag fills the bag; Make Offer is hidden until it's built
 *  (OFFERS_ENABLED). */
export function ProductPage({
  tile,
  look,
  onClose,
  embedded = false,
  visible = true,
}: {
  tile: PreviewTile;
  look: StorefrontLook;
  onClose: () => void;
  /** Drawn inside a host pane (a store feed's Listed items with one linked
   *  piece) instead of sliding over the screen: no back button, no claim on
   *  the phone's back gesture. */
  embedded?: boolean;
  /** For an embedded page: whether its pane is on screen. The sales-locked
   *  notice waits for that rather than firing while it's off to the side. */
  visible?: boolean;
}) {
  const navigate = useNavigate();
  const cartCount = useCartCount();
  function goCheckout() {
    void navigate({
      to: "/checkout/$productId",
      params: { productId: tile.id },
      search: { variant: variant?.id },
    });
  }
  // Straight to checkout. A store's shoppers never need an Oakmonte account:
  // checkout runs as the storefront's buyer (buyer-session.ts) and asks a
  // guest for an email; Oakmonte sign-in is for sellers.
  function buyNow() {
    goCheckout();
  }
  const { toast: bagToast, showBagToast } = useBagToast();
  // On a store's website the message button opens an enquiry about this
  // piece (EnquirySheet); anywhere else it falls back to plain Messages.
  const storefrontChat = useStorefrontChat();
  // The seller takes no messages: no message button, and no offers either,
  // since their answer would come back in Messages.
  const canMessage = storefrontChat?.messagesEnabled ?? true;
  const canOffer = OFFERS_ENABLED && canMessage;
  const { banner: offerBanner, showLocked } = useLockedBanner();
  const [enquiryOpen, setEnquiryOpen] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const [closing, setClosing] = useState(false);
  const [data, setData] = useState<ProductData | null | undefined>(undefined);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [photoIdx, setPhotoIdx] = useState(0);
  const reduceMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // A shopper opening a piece on the public store (not the seller, not a
  // preview): Growth and PostHog count it.
  const trackedStore = useContext(TrackedStoreContext);
  useEffect(() => {
    if (trackedStore) track("product_viewed", { store_id: trackedStore, product_id: tile.id });
  }, [trackedStore, tile.id]);

  useEffect(() => {
    let cancelled = false;
    void loadProduct(tile.id).then((d) => {
      if (cancelled) return;
      setData(d);
      const first = d?.variants.find(inStock) ?? d?.variants[0];
      setVariantId(first?.id ?? null);
    });
    const raf = requestAnimationFrame(() => setShown(true));
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [tile.id]);

  // In a drop that hasn't started: seen, not bought, until it starts
  // (drop-lock.ts). The server refuses it too; this is so the page says so.
  const [dropLock, setDropLock] = useState<DropLock | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let cancelled = false;
    void dropLocks(supabase, [tile.id])
      .then((locks) => {
        if (!cancelled) setDropLock(locks.get(tile.id) ?? null);
      })
      .catch((err) => console.error("product page: drop lock lookup failed", err));
    return () => {
      cancelled = true;
    };
  }, [tile.id]);
  const lockMsLeft = dropLock ? new Date(dropLock.startsAt).getTime() - now : 0;
  const dropLocked = lockMsLeft > 0;
  useEffect(() => {
    if (!dropLocked) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [dropLocked]);

  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function close() {
    if (closing) return;
    setClosing(true);
    setShown(false);
    closeTimer.current = setTimeout(onClose, reduceMotion ? 150 : CLOSE_MS);
  }
  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );
  // Armed a beat after mount: under StrictMode (dev) the hook's history
  // effect runs twice and its own cleanup pop would close the page at once.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), 80);
    return () => clearTimeout(t);
  }, []);
  useOverlayHistory(!embedded && armed && !closing, close);
  // On the live storefront the bottom bar stays over this page.
  useStorefrontPage(!embedded && !closing, close);

  const variants = data?.variants ?? [];
  const variant = variants.find((v) => v.id === variantId) ?? variants[0];
  const options = optionsOf(variants);
  const hasChoice = variants.length > 1 && options.length > 0;

  // The selected variant's photos; fall back to the tile's own photos.
  const urls = variant
    ? [variant.main_image_url, ...(variant.additional_image_urls ?? [])].filter(
        (u): u is string => !!u && u.trim() !== "",
      )
    : [];
  const photos = urls.length > 0 ? urls : tile.photos.map((p) => p.url);
  const price = variant?.price ?? tile.price;
  const compareAt = variant?.compare_at_price ?? tile.compareAtPrice;
  const soldOut = variant ? !inStock(variant) : false;
  // Every option gone: one "Sold out" says it, not three dead buttons.
  const allSoldOut = variants.length > 0 && !variants.some(inStock);

  // The selected variant, exactly as it will be bought. Prices and stock here
  // are what this page loaded; the bag re-checks them when it opens and the
  // server re-prices at checkout.
  function addToBag() {
    // No price (null or an unset 0) can't be ordered; the server refuses it.
    if (!data || !variant || !variant.price) return;
    const label = variantLabelOf(variant, variants.length);
    const ceiling = stockCeiling(variant);
    const added = addToCart({
      productId: tile.id,
      variantId: variant.id,
      title: data.title,
      variantLabel: label,
      imageUrl: photos[0] ?? null,
      unitPrice: variant.price,
      storeId: data.storeId,
      storeName: data.store?.brand_name ?? "Store",
      maxQuantity: ceiling,
    });
    showBagToast({
      // Nothing goes in only when the line is already full: every one in
      // stock, or as many as one order can carry.
      title: added > 0 ? "Added to your cart" : "Already in your cart",
      detail:
        added > 0
          ? label
            ? `${data.title} · ${label}`
            : data.title
          : ceiling !== null && ceiling < MAX_LINE_QTY
            ? "You have all the ones that are left."
            : `That's the most one order can take (${MAX_LINE_QTY}).`,
      image: photos[0] ?? null,
      viewBag: true,
    });
  }

  const pageStyle: CSSProperties = {
    background: look.background,
    backgroundImage: look.backgroundImage,
    fontFamily: look.fontFamily,
    color: look.textColor,
    transform: reduceMotion ? undefined : shown ? "translateX(0)" : "translateX(100%)",
    opacity: reduceMotion ? (shown ? 1 : 0) : 1,
    transition: reduceMotion
      ? "opacity 150ms ease"
      : `transform ${closing ? CLOSE_MS : OPEN_MS}ms ${PUSH}`,
    boxShadow: "-12px 0 32px rgba(0,0,0,0.25)",
  };
  const btn: CSSProperties = { background: look.textColor, color: look.background || "#000" };
  // Desktop (md and up) classes apply only to the full-screen page. This page
  // is portaled to <body>, outside the storefront's @container, so these are
  // viewport breakpoints; an embedded page lives in a phone-shaped feed pane
  // and keeps the phone layout whatever the window width.
  const d = (cls: string) => (embedded ? "" : cls);

  if (typeof document === "undefined") return null;
  return (
    <>
      {(() => {
        const page = (
          <div
            className={
              embedded
                ? "h-full overflow-y-auto overscroll-contain"
                : "fixed inset-0 z-[90] overflow-y-auto overscroll-contain"
            }
            style={
              embedded ? { ...pageStyle, transform: undefined, boxShadow: undefined } : pageStyle
            }
          >
            {!embedded && (
              <div
                // md: the bar's padding follows the content column below it
                // (1200px wide, 32px in), so Back lines up with the photos.
                className="sticky top-0 z-10 flex items-center justify-between px-3 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] md:px-[max(2rem,calc(50%-568px))] md:pt-4"
                style={{ background: look.background || undefined }}
              >
                <button
                  type="button"
                  onClick={close}
                  aria-label="Back"
                  className="grid h-10 w-10 place-items-center rounded-full bg-black/45 text-white md:flex md:w-auto md:gap-1 md:pl-2.5 md:pr-4 md:text-[14px] md:font-medium"
                >
                  <ChevronLeft size={22} />
                  <span className="hidden md:inline">Back</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void navigate({ to: "/cart", replace: onOverlayEntry() })}
                    aria-label={cartCount > 0 ? `Cart, ${cartCount} in it` : "Cart"}
                    className="relative grid h-10 w-10 place-items-center rounded-full bg-black/45 text-white"
                  >
                    <ShoppingBag size={19} />
                    {cartCount > 0 && (
                      <span className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-white px-1 text-[11px] font-bold tabular-nums text-black shadow">
                        {cartCount > 99 ? "99+" : cartCount}
                      </span>
                    )}
                  </button>
                  {data?.store && (
                    <ProductShareButton
                      handle={data.store.handle}
                      productId={tile.id}
                      title={data.title}
                    />
                  )}
                </div>
              </div>
            )}

            <div
              className={`mx-auto max-w-[520px] ${embedded ? "pb-[calc(env(safe-area-inset-bottom)+2rem)]" : "pb-[calc(env(safe-area-inset-bottom)+6.5rem)] md:pb-[calc(env(safe-area-inset-bottom)+2rem)]"} ${d("md:max-w-[1200px] md:px-8 md:pt-4")}`}
            >
              {/* md: photos on the left, details pinned on the right. */}
              <div
                className={d(
                  "md:grid md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:items-start md:gap-12",
                )}
              >
                <div>
                  <div
                    // Listed items (embedded): a smaller photo, so the name, price and buy
                    // buttons sit higher in the panel.
                    className={`${embedded ? "mx-auto w-[78%]" : "mx-3"} overflow-hidden rounded-3xl ${d("md:mx-0 md:rounded-2xl")}`}
                    style={{ background: look.tileBg }}
                  >
                    {photos.length > 0 ? (
                      <div
                        // md: no swiping with a mouse, so every photo is laid out
                        // as one column stacked top to bottom instead of a strip.
                        className={`flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${d("md:flex-col md:gap-1.5 md:overflow-visible md:snap-none")}`}
                        onScroll={(e) => {
                          const el = e.currentTarget;
                          setPhotoIdx(Math.round(el.scrollLeft / el.clientWidth));
                        }}
                      >
                        {photos.map((u, i) => (
                          <img
                            key={u + i}
                            src={u}
                            alt={i === 0 ? tile.title : ""}
                            className={`aspect-[4/5] w-full shrink-0 snap-center object-cover`}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="aspect-[4/5] w-full" />
                    )}
                  </div>
                  {photos.length > 1 && (
                    <div className={`mt-2 flex justify-center gap-1.5 ${d("md:hidden")}`}>
                      {photos.map((_, i) => (
                        <span
                          key={i}
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ background: look.textColor, opacity: i === photoIdx ? 1 : 0.3 }}
                        />
                      ))}
                    </div>
                  )}
                </div>

                <div
                  // md: pinned beside the photos; it scrolls inside itself if a long
                  // description is taller than the window.
                  className={`px-4 pt-4 ${d("md:sticky md:top-20 md:max-h-[calc(100dvh-6rem)] md:overflow-y-auto md:px-0 md:pt-0")}`}
                >
                  <h1 className={`text-[22px] font-medium leading-tight ${d("md:text-[32px]")}`}>
                    {data?.title ?? tile.title}
                  </h1>
                  {data && (
                    <ReportContentButton
                      kind="product"
                      targetId={tile.id}
                      className="inline-flex min-h-11 items-center gap-2 text-sm"
                      style={{ color: look.mutedColor }}
                    />
                  )}

                  {hasChoice &&
                    options.map((opt) => (
                      <div key={opt.slot} className="mt-3">
                        <p className="text-[14px]" style={{ color: look.mutedColor }}>
                          {opt.name}
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {opt.values.map((value) => {
                            const active = !!variant && valueOf(variant, opt.slot) === value;
                            const target = pickVariant(variants, variant, opt.slot, value);
                            // Struck through only when every variant with this
                            // value is sold out -- not just the one matching
                            // the other current choices.
                            const out = !variants.some(
                              (v) => valueOf(v, opt.slot) === value && inStock(v),
                            );
                            return (
                              <button
                                key={value}
                                type="button"
                                aria-pressed={active}
                                onClick={() => {
                                  if (!target) return;
                                  setVariantId(target.id);
                                  setPhotoIdx(0);
                                }}
                                className="rounded-full border px-3.5 py-1.5 text-[14px]"
                                style={{
                                  borderColor: look.textColor,
                                  background: active ? look.textColor : "transparent",
                                  color: active ? look.background || "#000" : look.textColor,
                                  opacity: out && !active ? 0.4 : 1,
                                  textDecoration: out ? "line-through" : undefined,
                                }}
                              >
                                {/* A colour shows its colour, not just its name:
                                    not everyone knows what "Sienna" looks like. */}
                                {normalizeOptionName(opt.name) === "color" ? (
                                  <span className="inline-flex items-center gap-2">
                                    <span
                                      aria-hidden="true"
                                      className="h-4 w-4 shrink-0 rounded-full border border-black/25"
                                      style={{ background: colorSwatchStyle(value) }}
                                    />
                                    {value}
                                  </span>
                                ) : (
                                  value
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                  <p className={`mt-3 text-[17px] ${d("md:mt-4 md:text-[22px]")}`}>
                    {price != null ? `₦${price.toLocaleString()}` : ""}
                    {compareAt != null && price != null && compareAt > price && (
                      <span
                        className="ml-2 text-[14px] line-through"
                        style={{ color: look.mutedColor }}
                      >
                        ₦{compareAt.toLocaleString()}
                      </span>
                    )}
                  </p>

                  <div className="mt-4 grid grid-cols-2 gap-2.5">
                    <div className="col-span-2 flex gap-2.5">
                      <button
                        type="button"
                        disabled={soldOut || dropLocked}
                        onClick={() => void buyNow()}
                        className="h-14 min-w-0 flex-1 rounded-2xl text-[18px] font-semibold tabular-nums disabled:opacity-40"
                        style={btn}
                      >
                        {soldOut
                          ? "Sold out"
                          : dropLocked
                            ? `Starts in ${formatCountdown(lockMsLeft)}`
                            : "Buy Now"}
                      </button>
                      {data && canMessage && (
                        <button
                          type="button"
                          aria-label="Message the seller"
                          onClick={() =>
                            storefrontChat
                              ? setEnquiryOpen(true)
                              : void navigate({
                                  to: "/messages",
                                  search: data.ownerUsername ? { to: data.ownerUsername } : {},
                                })
                          }
                          className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl"
                          style={btn}
                        >
                          <PaperPlaneTilt size={24} />
                        </button>
                      )}
                    </div>
                    {canOffer && !allSoldOut && (
                      <button
                        type="button"
                        disabled={soldOut || dropLocked || !variant?.price}
                        onClick={() => setOfferOpen(true)}
                        className="h-14 rounded-2xl text-[16px] font-semibold disabled:opacity-40"
                        style={btn}
                      >
                        Make Offer
                      </button>
                    )}
                    {!allSoldOut && (
                      <button
                        type="button"
                        disabled={soldOut || dropLocked || !data || !variant?.price}
                        onClick={addToBag}
                        // The whole row when Make Offer is hidden.
                        className={`h-14 rounded-2xl text-[16px] font-semibold disabled:opacity-40 ${canOffer ? "" : "col-span-2"}`}
                        style={btn}
                      >
                        Add to Cart
                      </button>
                    )}
                  </div>

                  {/* Buyer-protection note, switched off (Diadem, 2026-10-17): commented
                      out, not deleted, so it can come back. Restore the ShieldCheck
                      import at the top with it.
                  <div
                    className="mt-5 flex items-start gap-3 border-t pt-4"
                    style={{ borderColor: look.tileBg }}
                  >
                    <ShieldCheck size={28} className="mt-0.5 shrink-0" />
                    <p className="text-[14px] leading-snug">
                      ALL purchases in Oakmonte are covered by us. (it is physically impossible to
                      be scammed here and one in a trillion situations WILL be refunded)
                    </p>
                  </div>
                  */}

                  {data === undefined && <div className="mt-6 h-24" />}
                  {data === null && (
                    <p className="mt-6 text-[14px]" style={{ color: look.mutedColor }}>
                      This product isn&apos;t available right now.
                    </p>
                  )}
                  {data?.description && (
                    <div className="mt-5 border-t pt-4" style={{ borderColor: look.tileBg }}>
                      <p className="text-[16px] font-medium">Description</p>
                      <ul
                        className="mt-1.5 list-disc space-y-1 pl-5 text-[15px] leading-relaxed"
                        style={{ color: look.mutedColor }}
                      >
                        {descriptionLines(data.description).map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {data?.store && (
                    <div
                      className="mt-5 flex items-center gap-3 border-t pt-4"
                      style={{ borderColor: look.tileBg }}
                    >
                      {data.store.logo_url ? (
                        <img
                          src={data.store.logo_url}
                          alt=""
                          className="h-11 w-11 rounded-full object-cover"
                        />
                      ) : (
                        <span
                          className="grid h-11 w-11 place-items-center rounded-full text-[16px]"
                          style={{ background: look.tileBg }}
                        >
                          {data.store.brand_name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <p className="text-[15px] font-medium">{data.store.brand_name}</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
        return embedded ? page : createPortal(page, document.body);
      })()}
      {bagToast}
      {offerBanner}
      {offerOpen && data && variant?.price != null && (
        <OfferSheet
          product={{
            id: tile.id,
            variantId: variant.id,
            title: data.title,
            variantLabel: variantLabelOf(variant, variants.length),
            price: variant.price,
            image: photos[0] ?? null,
          }}
          onClose={() => setOfferOpen(false)}
          onSent={() => {
            setOfferOpen(false);
            if (storefrontChat) {
              storefrontChat.openMessages();
              close();
              storefrontChat.afterSend("offer");
            } else showLocked("Offer sent. The answer shows in Messages → Offers.");
          }}
        />
      )}
      {enquiryOpen && data && (
        <EnquirySheet
          product={{
            id: tile.id,
            title: data.title,
            price: variant?.price ?? null,
            images: photos.slice(0, 6),
          }}
          onClose={() => setEnquiryOpen(false)}
          onSent={() => {
            setEnquiryOpen(false);
            storefrontChat?.openMessages();
            close();
            storefrontChat?.afterSend("enquiry");
          }}
        />
      )}
    </>
  );
}

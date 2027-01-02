import { useEffect, useRef, useState } from "react";
import { createIsomorphicFn } from "@tanstack/react-start";
import { checkoutAuthClient } from "@/lib/buyer-session";
import { authedFetch } from "@/lib/authed-fetch";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { stockCeiling, variantLabelOf } from "@/lib/order-lines";
import { productParam } from "@/lib/product-link";
import { checkoutCard, shareMeta, type ShareCard } from "@/lib/share-meta";
import { loadCheckoutProduct } from "@/lib/storefront-data";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { CheckoutShell } from "@/components/checkout/CheckoutShell";
import { DeliveryCheckout } from "@/components/checkout/DeliveryCheckout";

// A seller can share this page's link ("Straight to checkout"), so a direct
// visit carries the product's card in its HTML for WhatsApp to read. Only the
// card: the page itself still loads in the browser, and a buyer coming from
// Buy Now skips this. A failure costs the picture, never the checkout.
type Shared = { card: ShareCard; ground: string };

const getShared = createIsomorphicFn()
  .server(async (productId: string): Promise<Shared | null> => {
    const id = productParam(productId);
    if (!id) return null;
    try {
      const found = await loadCheckoutProduct(id);
      if (!found) return null;
      // The store's colour too, so the page doesn't open black and change.
      const { groundOfTheme } = await import("@/components/store-themes/theme-ground");
      return { card: checkoutCard(found), ground: groundOfTheme(found.themeSlug) };
    } catch (err) {
      console.error("checkout: share card failed", err);
      return null;
    }
  })
  .client(async (_productId: string): Promise<Shared | null> => null);

export const Route = createFileRoute("/checkout/$productId")({
  validateSearch: (s: Record<string, unknown>): { variant?: string; offer?: string } => ({
    variant: typeof s.variant === "string" && s.variant ? s.variant : undefined,
    // An accepted offer (Messages -> Offers): checkout charges its agreed price.
    offer: typeof s.offer === "string" && s.offer ? s.offer : undefined,
  }),
  loader: ({ params }) => getShared(params.productId),
  head: ({ loaderData }) => ({
    meta: [
      { title: "Checkout — Oakmonte" },
      { name: "robots", content: "noindex" },
      ...(loaderData ? shareMeta(loaderData.card) : []),
    ],
  }),
  component: CheckoutPage,
});

type Choice = {
  id: string;
  label: string;
  price: number | null;
  image: string | null;
  soldOut: boolean;
};

type Summary = {
  storeId: string;
  storeHandle: string | null;
  /** The variant being bought; null while the buyer still has to pick one. */
  chosen: Choice | null;
  choices: Choice[];
  /** "Size / Color", for the picker's heading. */
  choiceName: string;
  title: string;
  variantLabel: string | null;
  price: number | null;
  image: string | null;
};

async function loadSummary(
  productId: string,
  variantId?: string,
  offer?: string,
): Promise<Summary | null> {
  const { data, error } = await supabase
    .from("products")
    .select(
      "store_id, title, stores(store_username), product_variants(id, price, option1_name, option2_name, option3_name, option1_value, option2_value, option3_value, main_image_url, stock_qty, continue_selling_out_of_stock)",
    )
    .eq("id", productId)
    .eq("status", "active")
    .order("created_at", { referencedTable: "product_variants", ascending: true })
    .maybeSingle();
  // Not reaching the shop isn't the same as the piece being gone.
  if (error) throw error;
  if (!data) return null;
  const variants = data.product_variants ?? [];
  const named = variants.find((x) => x.id === variantId);
  // A shared link names no size or colour, and one it did name may be gone
  // since: the buyer picks, rather than being sold whichever came first. An
  // offer is already for one exact piece.
  const v = named ?? (variants.length === 1 || offer ? variants[0] : undefined);
  const shown = v ?? variants[0];
  const choices = variants.map((x) => ({
    id: x.id,
    label: variantLabelOf(x, variants.length) ?? "One size",
    price: x.price,
    image: x.main_image_url,
    soldOut: stockCeiling(x) === 0,
  }));
  return {
    storeId: data.store_id,
    storeHandle: data.stores?.store_username ?? null,
    chosen: choices.find((c) => c.id === v?.id) ?? null,
    choices,
    choiceName:
      [shown?.option1_name, shown?.option2_name, shown?.option3_name]
        .map((n) => n?.trim())
        .filter(Boolean)
        .join(" / ") || "an option",
    title: data.title ?? "Untitled",
    variantLabel: v ? variantLabelOf(v, variants.length) : null,
    price: v?.price ?? null,
    image: shown?.main_image_url ?? null,
  };
}

// Buy Now: one product, straight from its page. The address, courier and
// payment steps are DeliveryCheckout, shared with the bag's checkout.
function CheckoutPage() {
  const { productId } = Route.useParams();
  const { variant, offer } = Route.useSearch();
  const navigate = useNavigate();
  const shared = Route.useLoaderData();
  const [summary, setSummary] = useState<Summary | null | undefined>(undefined);
  // A private price can cover several pieces; the server charges the offer's
  // own number either way, this is so the page (and the courier quote) match.
  const [quantity, setQuantity] = useState(1);

  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // Only the newest read counts: an old size's answer landing late would
    // put that size back, and the buyer would pay for it.
    let stale = false;
    setFailed(false);
    const read = loadSummary(productId, variant, offer).then(async (s) => {
      // The agreed price, for show. The server re-checks the offer and charges
      // its price whatever this page says.
      if (s && offer) {
        try {
          const res = await authedFetch("/api/offers", {}, await checkoutAuthClient(productId));
          const body = (await res.json()) as {
            offers?: { id: string; agreed: number | null; status: string; quantity?: number }[];
          };
          const o = body.offers?.find((x) => x.id === offer && x.status === "accepted");
          if (o?.agreed != null) s = { ...s, price: o.agreed };
          if (o?.quantity && o.quantity > 1) setQuantity(o.quantity);
        } catch {
          // Shows the list price; the order still uses the offer's.
        }
      }
      if (!stale) setSummary(s);
    });
    read.catch(() => {
      if (!stale) setFailed(true);
    });
    return () => {
      stale = true;
    };
  }, [productId, variant, offer, attempt]);

  function back() {
    if (window.history.length > 1) window.history.back();
    // Opened straight from a shared link: back is the product itself.
    else if (summary?.storeHandle)
      void navigate({
        to: "/shop/$storeUsername",
        params: { storeUsername: summary.storeHandle },
        search: { product: productId },
      });
    else void navigate({ to: "/home" });
  }

  const allSoldOut = !!summary && !offer && summary.choices.every((c) => c.soldOut);
  const soldOut = allSoldOut || (!offer && !!summary?.chosen?.soldOut);
  // The size (or colour) is picked on this same page. Folded away once there
  // is one, and an offer is already for one exact piece.
  const [changing, setChanging] = useState(false);
  const canChange = !!summary && !offer && summary.choices.length > 1;
  const picking = !!summary && !allSoldOut && !offer && (!summary.chosen || soldOut || changing);
  const mixedPrices = new Set(summary?.choices.map((c) => c.price)).size > 1;
  // What is bought is the choice shown, never one the link named that is gone
  // since. While the summary loads, the link's word is all there is.
  const chosenId = summary ? summary.chosen?.id : variant;
  // Until the summary is in, there may be a choice to make: price nothing.
  const needsChoice = summary ? !summary.chosen || soldOut : !variant && !offer;
  const choicesRef = useRef<HTMLDivElement>(null);
  // Pay was tapped with nothing picked: go there, and say so.
  // Counted, so a second tap scrolls again.
  const [nudged, setNudged] = useState(0);
  // Once the message is on the page: its arrival moves things, and iOS drops
  // a smooth scroll that is already running when they do.
  useEffect(() => {
    if (nudged) choicesRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [nudged]);

  return (
    <CheckoutShell
      storeId={summary?.storeId}
      ground={shared?.ground}
      back={
        <button
          type="button"
          onClick={back}
          aria-label="Back"
          className="grid h-10 w-10 place-items-center rounded-full bg-page-ink/10"
        >
          <ChevronLeft size={22} />
        </button>
      }
    >
      {summary === null && <p className="text-page-ink/60">This product isn&apos;t available.</p>}
      {summary && (
        <div className="flex items-center gap-3 rounded-2xl bg-page-ink/[0.06] p-3">
          {summary.image && (
            <img src={summary.image} alt="" className="h-16 w-16 rounded-xl object-cover" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-medium">{summary.title}</p>
            {summary.variantLabel && (
              <p className="text-[13px] text-page-ink/55">
                {summary.variantLabel}
                {canChange && !picking && (
                  <button
                    type="button"
                    onClick={() => setChanging(true)}
                    className="-my-2 ml-1 px-1.5 py-2 font-medium text-page-ink/85 underline underline-offset-2"
                  >
                    Change
                  </button>
                )}
              </p>
            )}
            {quantity > 1 && summary.price != null && (
              <p className="text-[13px] text-page-ink/55">
                {quantity} × ₦{summary.price.toLocaleString()}
              </p>
            )}
          </div>
          {summary.price != null && (
            <p className="text-[15px]">₦{(summary.price * quantity).toLocaleString()}</p>
          )}
        </div>
      )}

      {summary === undefined && failed && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-page-ink/[0.06] p-4">
          <p className="text-[14px] text-page-ink/70">
            Couldn&apos;t load what you&apos;re buying.
          </p>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="shrink-0 py-1 text-[14px] font-semibold underline underline-offset-4"
          >
            Try again
          </button>
        </div>
      )}
      {summary === undefined && !failed && (
        <div aria-hidden className="h-[88px] animate-pulse rounded-2xl bg-page-ink/[0.06]" />
      )}

      {summary && allSoldOut && (
        <div className="mt-5 text-center">
          <p className="text-[17px] font-semibold">Sold out</p>
          <p className="mt-1 text-[14px] text-page-ink/60">Someone got there first.</p>
          {summary.storeHandle && (
            <Link
              to="/shop/$storeUsername"
              params={{ storeUsername: summary.storeHandle }}
              className="mt-5 inline-flex h-12 items-center rounded-full bg-page-ink px-7 text-[15px] font-semibold text-page"
            >
              See the rest of the store
            </Link>
          )}
        </div>
      )}

      {summary && picking && (
        <div ref={choicesRef} className="mt-6">
          <p className="text-[15px] font-semibold">Choose {summary.choiceName}</p>
          {(soldOut || nudged > 0) && (
            <p
              role={nudged ? "alert" : undefined}
              className={`mt-1 text-[14px] ${nudged ? "text-page-bad" : "text-page-ink/60"}`}
            >
              {soldOut ? "That one just sold out. These are left." : "Pick one to carry on."}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {summary.choices.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={c.soldOut}
                aria-pressed={c.id === summary.chosen?.id}
                onClick={() => {
                  setChanging(false);
                  setNudged(0);
                  // Shown at once; the address bar's change re-reads it.
                  setSummary({
                    ...summary,
                    chosen: c,
                    variantLabel: c.label,
                    price: c.price,
                    image: c.image ?? summary.image,
                  });
                  void navigate({
                    to: "/checkout/$productId",
                    params: { productId },
                    search: { variant: c.id },
                    replace: true,
                    // Same page: stay where they are.
                    resetScroll: false,
                  });
                }}
                className={`flex min-h-12 items-center gap-2 rounded-2xl border-[1.5px] px-4 text-left text-[15px] active:bg-page-ink/10 disabled:opacity-40 ${
                  c.id === summary.chosen?.id && !c.soldOut
                    ? "border-page-ink bg-page-ink/10"
                    : "border-page-ink/35"
                }`}
              >
                <span className={c.soldOut ? "line-through" : "font-medium"}>{c.label}</span>
                {/* Prices only when they differ: the summary already has one. */}
                {!c.soldOut && c.price != null && mixedPrices && (
                  <span className="text-page-ink/60">₦{c.price.toLocaleString()}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {summary !== null && !allSoldOut && (
        <DeliveryCheckout
          lines={
            quantity > 1
              ? { productId, variantId: chosenId, quantity }
              : { productId, variantId: chosenId }
          }
          storeId={summary?.storeId ?? null}
          offerId={offer}
          subtotal={summary?.price != null ? summary.price * quantity : null}
          subtotalLabel={quantity > 1 ? `${quantity} items` : "Item"}
          onNeedsChoice={needsChoice ? () => setNudged((n) => n + 1) : undefined}
        />
      )}
    </CheckoutShell>
  );
}

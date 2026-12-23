import { useEffect, useState } from "react";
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
const getCard = createIsomorphicFn()
  .server(async (productId: string): Promise<ShareCard | null> => {
    const id = productParam(productId);
    if (!id) return null;
    try {
      const found = await loadCheckoutProduct(id);
      return found && checkoutCard(found);
    } catch (err) {
      console.error("checkout: share card failed", err);
      return null;
    }
  })
  .client(async (_productId: string): Promise<ShareCard | null> => null);

export const Route = createFileRoute("/checkout/$productId")({
  validateSearch: (s: Record<string, unknown>): { variant?: string; offer?: string } => ({
    variant: typeof s.variant === "string" && s.variant ? s.variant : undefined,
    // An accepted offer (Messages -> Offers): checkout charges its agreed price.
    offer: typeof s.offer === "string" && s.offer ? s.offer : undefined,
  }),
  loader: ({ params }) => getCard(params.productId),
  head: ({ loaderData }) => ({
    meta: [
      { title: "Checkout — Oakmonte" },
      { name: "robots", content: "noindex" },
      ...(loaderData ? shareMeta(loaderData) : []),
    ],
  }),
  component: CheckoutPage,
});

type Choice = { id: string; label: string; price: number | null; soldOut: boolean };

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
  const { data } = await supabase
    .from("products")
    .select(
      "store_id, title, stores(store_username), product_variants(id, price, option1_name, option2_name, option3_name, option1_value, option2_value, option3_value, main_image_url, stock_qty, continue_selling_out_of_stock)",
    )
    .eq("id", productId)
    .eq("status", "active")
    .order("created_at", { referencedTable: "product_variants", ascending: true })
    .maybeSingle();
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
  const [summary, setSummary] = useState<Summary | null | undefined>(undefined);
  // A private price can cover several pieces; the server charges the offer's
  // own number either way, this is so the page (and the courier quote) match.
  const [quantity, setQuantity] = useState(1);

  useEffect(() => {
    void loadSummary(productId, variant, offer).then(async (s) => {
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
      setSummary(s);
    });
  }, [productId, variant, offer]);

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
  const picking = !!summary && !summary.chosen;
  // A link naming a piece (Buy Now) shows the form while the summary loads;
  // one that doesn't waits, since the buyer may have a choice to make first.
  const ready = summary ? !picking && !soldOut : summary === undefined && !!(variant || offer);

  return (
    <CheckoutShell
      back={
        <button
          type="button"
          onClick={back}
          aria-label="Back"
          className="grid h-10 w-10 place-items-center rounded-full bg-white/10"
        >
          <ChevronLeft size={22} />
        </button>
      }
    >
      {summary === null && <p className="text-white/60">This product isn&apos;t available.</p>}
      {summary && (
        <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3">
          {summary.image && (
            <img src={summary.image} alt="" className="h-16 w-16 rounded-xl object-cover" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-medium">{summary.title}</p>
            {summary.variantLabel && (
              <p className="text-[13px] text-white/55">{summary.variantLabel}</p>
            )}
            {quantity > 1 && summary.price != null && (
              <p className="text-[13px] text-white/55">
                {quantity} × ₦{summary.price.toLocaleString()}
              </p>
            )}
          </div>
          {summary.price != null && (
            <p className="text-[15px]">₦{(summary.price * quantity).toLocaleString()}</p>
          )}
        </div>
      )}

      {summary && soldOut && (
        <div className="mt-5 text-center">
          <p className="text-[17px] font-semibold">Sold out</p>
          <p className="mt-1 text-[14px] text-white/60">
            {allSoldOut ? "Someone got there first." : "This one just went. Others are left."}
          </p>
          {summary.storeHandle && (
            <Link
              to="/shop/$storeUsername"
              params={{ storeUsername: summary.storeHandle }}
              search={allSoldOut ? {} : { product: productId }}
              className="mt-5 inline-flex h-12 items-center rounded-full bg-white px-7 text-[15px] font-semibold text-black"
            >
              {allSoldOut ? "See the rest of the store" : "See what's left"}
            </Link>
          )}
        </div>
      )}

      {summary && picking && !allSoldOut && (
        <div className="mt-6">
          <p className="mb-3 text-[15px] font-semibold">Choose {summary.choiceName}</p>
          <div className="flex flex-col gap-2">
            {summary.choices.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={c.soldOut}
                onClick={() =>
                  void navigate({
                    to: "/checkout/$productId",
                    params: { productId },
                    search: { variant: c.id },
                    replace: true,
                  })
                }
                className="flex min-h-12 items-center justify-between gap-3 rounded-2xl border border-white/35 px-4 text-left text-[15px] active:bg-white/10 disabled:opacity-40"
              >
                <span className={c.soldOut ? "line-through" : "font-medium"}>{c.label}</span>
                <span className="shrink-0 text-white/60">
                  {c.soldOut ? "Sold out" : c.price != null ? `₦${c.price.toLocaleString()}` : ""}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {ready && (
        <DeliveryCheckout
          lines={
            quantity > 1
              ? { productId, variantId: variant, quantity }
              : { productId, variantId: variant }
          }
          storeId={summary?.storeId ?? null}
          offerId={offer}
          subtotal={summary?.price != null ? summary.price * quantity : null}
          subtotalLabel={quantity > 1 ? `${quantity} items` : "Item"}
        />
      )}
    </CheckoutShell>
  );
}

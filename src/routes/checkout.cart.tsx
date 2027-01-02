import { useMemo, useState } from "react";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { ShoppingBag } from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { CheckoutShell } from "@/components/checkout/CheckoutShell";
import { DeliveryCheckout } from "@/components/checkout/DeliveryCheckout";
import { useFreshCart } from "@/components/cart/use-fresh-cart";
import { useNavigateUp } from "@/hooks/use-back";
import {
  lineCount,
  lineStatus,
  subtotalOf,
  useCart,
  useCartReady,
  type CartItem,
} from "@/lib/cart";

export const Route = createFileRoute("/checkout/cart")({
  validateSearch: (s: Record<string, unknown>): { store?: string } => ({
    store: typeof s.store === "string" && s.store ? s.store : undefined,
  }),
  head: () => ({ meta: [{ title: "Checkout — Oakmonte" }] }),
  component: CartCheckoutPage,
});

const naira = (n: number) => `₦${n.toLocaleString()}`;

// Checkout for one store's lines from the bag: one order, several items, one
// courier. Same delivery and payment steps as Buy Now (DeliveryCheckout); the
// server prices every line again and refuses a bag that spans stores.
function CartCheckoutPage() {
  const { store } = Route.useSearch();
  const navigateUp = useNavigateUp();
  const ready = useCartReady();
  const cart = useCart();
  // Once the order exists its lines leave the bag, but this page stays up
  // until the browser reaches Paystack. Frozen so it keeps showing what was
  // ordered instead of flashing "nothing to check out" on the way out.
  const [frozen, setFrozen] = useState<CartItem[] | null>(null);
  const live = useMemo(() => cart.filter((i) => i.storeId === store), [cart, store]);
  const lines = frozen ?? live;
  const { fresh, queried, failed } = useFreshCart(lines, ready && !frozen);

  const statuses = lines.map((l) => lineStatus(l, fresh, queried));
  const problem = statuses.some((s) => s === "gone" || s === "soldout" || s === "needsChoice");
  const checking = !failed && statuses.some((s) => s === "checking");
  const subtotal = subtotalOf(lines);
  const count = lineCount(lines);
  const orderLines = useMemo(
    () => ({
      items: lines.map((l) => ({
        productId: l.productId,
        variantId: l.variantId,
        quantity: l.quantity,
        // A private price: the server checks it and charges its own price.
        ...(l.offerId ? { offerId: l.offerId } : {}),
      })),
    }),
    [lines],
  );

  const back = (
    <BackButton
      to={{ to: "/cart" }}
      icon="chevron"
      alwaysShow
      ariaLabel="Back to your cart"
      className="grid h-10 w-10 place-items-center rounded-full bg-page-ink/10"
    />
  );

  if (!ready)
    return (
      <CheckoutShell back={back} storeId={store}>
        {null}
      </CheckoutShell>
    );

  if (lines.length === 0) {
    return (
      <CheckoutShell back={back} storeId={store}>
        <div className="flex flex-col items-center px-6 pt-16 text-center">
          <span className="grid h-[72px] w-[72px] place-items-center rounded-full bg-page-ink/[0.06] text-page-ink/60">
            <ShoppingBag size={28} />
          </span>
          <p className="mt-5 text-[18px] font-semibold">Nothing to check out</p>
          <p className="mt-2 text-[14px] leading-relaxed text-page-ink/55">
            There&apos;s nothing from this store in your cart any more.
          </p>
          <button
            type="button"
            onClick={() => navigateUp({ to: "/cart" })}
            className="mt-6 h-12 rounded-full bg-page-ink px-8 text-[16px] font-semibold text-page active:scale-[0.98]"
          >
            Back to your cart
          </button>
        </div>
      </CheckoutShell>
    );
  }

  return (
    <CheckoutShell back={back} storeId={store}>
      <div className="rounded-2xl bg-page-ink/[0.06] p-3">
        <p className="px-1 pb-1 text-[13px] text-page-ink/55">
          {count} {count === 1 ? "piece" : "pieces"} from {lines[0].storeName}
        </p>
        <ul className="divide-y divide-page-ink/30">
          {lines.map((l, i) => {
            const total = subtotalOf([l]);
            const status = statuses[i];
            return (
              <li key={l.variantId} className="flex items-center gap-3 py-2.5">
                {l.imageUrl ? (
                  <img
                    src={l.imageUrl}
                    alt=""
                    className="h-14 w-14 shrink-0 rounded-xl object-cover"
                  />
                ) : (
                  <span className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-page-ink/[0.06] text-page-ink/40">
                    <ShoppingBag size={18} />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-medium">{l.title}</p>
                  <p className="text-[13px] text-page-ink/55">
                    {[l.variantLabel, `Qty ${l.quantity}`].filter(Boolean).join(" · ")}
                  </p>
                  {(status === "gone" || status === "soldout") && (
                    <p className="text-[13px] text-page-bad">
                      {status === "soldout" ? "Sold out" : "No longer available"}
                    </p>
                  )}
                  {status === "needsChoice" && (
                    <p className="text-[13px] text-page-ink/70">Pick an option in your cart</p>
                  )}
                </div>
                {total != null && (
                  <p className="shrink-0 text-[15px] tabular-nums">{naira(total)}</p>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {problem && (
        <div className="mt-3 rounded-2xl border border-page-ink/35 p-4 text-[14px] leading-snug text-page-ink/75">
          Something in this order changed since you added it.{" "}
          <button
            type="button"
            onClick={() => navigateUp({ to: "/cart" })}
            className="font-semibold text-page-ink underline underline-offset-2"
          >
            Sort it out in your cart
          </button>
        </div>
      )}

      <DeliveryCheckout
        lines={orderLines}
        storeId={store ?? null}
        subtotal={subtotal}
        subtotalLabel={count === 1 ? "Item" : `Items (${count})`}
        blockedReason={
          problem ? "Fix the changes in your cart first." : checking ? "Checking prices…" : null
        }
        // The bag keeps its lines until the order is paid (the order page
        // takes them out then): backing out of Paystack's page must leave
        // the buyer something to check out again.
        onOrderCreated={() => setFrozen(lines)}
      />
    </CheckoutShell>
  );
}

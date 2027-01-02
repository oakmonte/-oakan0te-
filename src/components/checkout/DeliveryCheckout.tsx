import { useCallback, useEffect, useMemo, useState } from "react";
import { SELF_SERVICE_CODE } from "@/lib/product-delivery";
import { checkoutAuthClient } from "@/lib/buyer-session";
import {
  addressRequest,
  loadDraft,
  missingFields,
  saveDraft,
  type CheckoutField,
  type CheckoutForm,
} from "@/lib/checkout-form";
import { loadAllStates } from "@/lib/region-data";
import { authedFetch } from "@/lib/authed-fetch";
import { checkoutAnalyticsId, track } from "@/lib/analytics";
import { CheckoutFields } from "./CheckoutFields";
import { useDeliveryQuote, type CheckedAddress, type Courier } from "./use-delivery-quote";

/** What is being bought, in the shape /api/shipping/rates and /api/orders read
 *  (see parseOrderLines): one product from Buy Now, or one store's bag lines.
 *  Ids and counts only; the server prices everything. */
export type CheckoutLines =
  | { productId: string; variantId?: string; quantity?: number }
  | { items: { productId: string; variantId: string; quantity: number; offerId?: string }[] };

const EMPTY: CheckoutForm = {
  name: "",
  email: "",
  phone: "",
  phoneCountry: "NG",
  addressLine: "",
  addressLine2: "",
  country: "Nigeria",
  countryCode: "NG",
  stateName: "",
  city: "",
  postalCode: "",
  coords: null,
};

const naira = (n: number) => `₦${n.toLocaleString()}`;

/** The name the buyer's sign-in gave us (Google, Apple, sign-up), read the
 *  way getDisplayNameFromUser in lib/auth.ts reads it. Copied, not imported:
 *  that module brings the whole sign-in flow into the storefront's checkout. */
function accountNameOf(meta: Record<string, unknown> | undefined): string | null {
  for (const candidate of [meta?.full_name, meta?.name]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return null;
}

/** Everything after "what am I buying", on one page: who and where
 *  (guest-friendly), delivery prices that load themselves once the address is
 *  complete, the total, and Pay. Shared by Buy Now (/checkout/$productId) and
 *  the bag (/checkout/cart). The page above it owns the summary of what's
 *  being bought.
 *
 *  One page, not steps, because many buyers arrive from a link inside
 *  Instagram, WhatsApp or TikTok: a slow webview, no saved details, and a Back
 *  button that leaves. */
export function DeliveryCheckout({
  lines,
  storeId,
  offerId,
  subtotal,
  subtotalLabel,
  blockedReason,
  onNeedsChoice,
  onOrderCreated,
}: {
  lines: CheckoutLines;
  /** The store being bought from, for the seller's Growth page (how many
   *  opened checkout and left before Pay). Null until the page knows it. */
  storeId: string | null;
  /** An accepted offer: the order is charged its agreed price. */
  offerId?: string;
  /** Naira, the page's own reading of the items. Null hides the totals (the
   *  summary hasn't loaded). Replaced by the server's figure once rates come
   *  back, since that is the one the order is charged. */
  subtotal: number | null;
  subtotalLabel: string;
  /** Why the order can't be placed right now, shown under the button. */
  blockedReason?: string | null;
  /** Given while the buyer hasn't picked a size yet: nothing is priced, and
   *  Pay calls this to take them to the choice. */
  onNeedsChoice?: () => void;
  /** The order exists; called just before leaving for payment. */
  onOrderCreated?: () => void;
}) {
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [form, setForm] = useState<CheckoutForm>(EMPTY);
  const change = useCallback(
    (patch: Partial<CheckoutForm>) => setForm((f) => ({ ...f, ...patch })),
    [],
  );
  const [showErrors, setShowErrors] = useState(false);
  // The first field to fix, taken to once its message is on the page: the
  // message moves things, and iOS drops a smooth scroll running as they do.
  const [goTo, setGoTo] = useState<{ field: CheckoutField } | null>(null);
  useEffect(() => {
    if (!goTo) return;
    const spot = document.querySelector<HTMLElement>(`[data-checkout-field="${goTo.field}"]`);
    // Country and state are buttons: those are only scrolled to.
    spot?.querySelector("input")?.focus({ preventScroll: true });
    spot?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [goTo]);
  /** The delivery option the buyer tapped; until they do, the cheapest. */
  const [tapped, setTapped] = useState<string | null>(null);
  // Only the picked courier shows; "Other delivery options" opens the list.
  const [courierListOpen, setCourierListOpen] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState("");
  /** A dearer total the server told us about, and we told the buyer. */
  const [newTotalKobo, setNewTotalKobo] = useState<number | null>(null);
  // Asked once, up front: buying can be switched on before the payment key is
  // in, and a buyer should hear "not yet" before typing an address, not after.
  const [notOpen, setNotOpen] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/checkout/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { payments?: boolean; delivery?: boolean } | null) => {
        if (cancelled || !s) return;
        // Delivery is checked too: without the courier key the quote step
        // fails, so the buyer would still have typed a whole address for nothing.
        if (s.payments === false)
          setNotOpen(
            "Payments open soon. This store can't take payment just yet — check back shortly.",
          );
        else if (s.delivery === false)
          setNotOpen(
            "Delivery opens soon. This store can't book delivery just yet — check back shortly.",
          );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const blocked = blockedReason ?? notOpen;

  // Compared by value, not identity: callers build `lines` inline.
  const linesKey = JSON.stringify(lines);
  const productIds = "productId" in lines ? [lines.productId] : lines.items.map((i) => i.productId);
  const productsKey = productIds.join(",");

  // Once the store is known, so the seller's count can find it. By product,
  // so picking a size on the page isn't a second checkout.
  useEffect(() => {
    if (!storeId) return;
    track("checkout_started", { store_id: storeId, product_ids: productsKey.split(",") });
  }, [productsKey, storeId]);

  useEffect(() => {
    void loadAllStates();
  }, []);

  // What they typed before leaving for Paystack (checkout-form.ts). Read after
  // mount, so the server's HTML and the first client render agree; saved only
  // once it has been read, or the empty form would overwrite it.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    const draft = loadDraft();
    if (draft) setForm((f) => ({ ...f, ...draft }));
    setRestored(true);
  }, []);
  useEffect(() => {
    if (restored) saveDraft(form);
  }, [form, restored]);

  // The email field is skipped only for a buyer checking out as their own
  // account (it's on file); an anonymous buyer -- a guest, or the seller
  // trying their own store -- is asked for one. A signed-in buyer's name is
  // filled in from their account too (Diadem, 2026-12-08), unless they've
  // already started typing; they can still change it for the courier.
  useEffect(() => {
    void checkoutAuthClient(productIds[0] ?? "")
      .then((client) => client.auth.getSession())
      .then(({ data }) => {
        const user = data.session?.user;
        if (!user || user.is_anonymous) {
          setUserEmail(null);
          return;
        }
        setUserEmail(user.email ?? null);
        const accountName = accountNameOf(user.user_metadata);
        if (accountName) setForm((f) => (f.name ? f : { ...f, name: accountName }));
      })
      .catch(() => setUserEmail(null));
    // Once per checkout: the store doesn't change while the page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back from Paystack's page can restore this one from the back/forward
  // cache, frozen mid-"Opening payment". Let the buyer try again.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setPlacing(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const missing = useMemo(() => missingFields(form, !!userEmail), [form, userEmail]);
  const wrong = useMemo(() => new Set(showErrors ? missing : []), [showErrors, missing]);
  const quote = useDeliveryQuote({
    form,
    complete: restored && missing.length === 0,
    linesKey,
    paused: !!onNeedsChoice,
  });
  const { address, rates } = quote;
  const couriers = rates?.couriers ?? null;
  const pick = couriers?.find((c) => c.serviceCode === tapped) ?? couriers?.[0] ?? null;

  const itemsTotal =
    subtotal == null
      ? null
      : // The rates' total is at listed prices; an agreed price (Buy Now's
        // offer, or a bag line's private price) is only known here.
        rates?.itemsKobo != null &&
          !offerId &&
          !("items" in lines && lines.items.some((i) => i.offerId))
        ? rates.itemsKobo / 100
        : subtotal;
  const ownTotalKobo =
    pick && itemsTotal != null ? Math.round((itemsTotal + pick.price) * 100) : null;
  const totalKobo = ownTotalKobo == null ? null : Math.max(ownTotalKobo, newTotalKobo ?? 0);
  // That dearer total was for one address, one bag and one courier.
  const totalFor = `${quote.wanted}|${linesKey}|${tapped}`;
  useEffect(() => {
    setNewTotalKobo(null);
    setPlaceError("");
  }, [totalFor]);

  const working = quote.checking || quote.pricing;

  function tapPay() {
    if (blocked || placing) return;
    if (onNeedsChoice) {
      onNeedsChoice();
      return;
    }
    if (missing.length > 0) {
      setShowErrors(true);
      setGoTo({ field: missing[0] });
      return;
    }
    if (address && pick) void placeOrder(address, pick);
    else quote.refresh();
  }

  async function placeOrder(to: CheckedAddress, courier: Courier) {
    setPlaceError("");
    setPlacing(true);
    // Stays "placing" once the order exists: the page is on its way out, and a
    // second tap in that gap would create a second order.
    let leaving = false;
    try {
      const typed = addressRequest(form);
      const analyticsId = checkoutAnalyticsId();
      const res = await authedFetch(
        "/api/orders",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(analyticsId ? { "X-PostHog-Distinct-ID": analyticsId } : {}),
          },
          body: JSON.stringify({
            ...lines,
            offerId,
            serviceCode: courier.serviceCode,
            addressCode: to.addressCode,
            name: typed.name,
            phone: typed.phone,
            countryCode: typed.countryCode,
            email: typed.email,
            address: to.formattedAddress || typed.address,
            placeToken: to.placeToken,
            lat: to.lat,
            lng: to.lng,
            // What the button said. The server prices the order itself and
            // only uses this to stop if it came out dearer.
            shownTotalKobo: totalKobo,
          }),
        },
        // As the storefront's buyer (anonymous for a guest or the seller trying
        // their own store), so an offer accepted for that buyer is honoured.
        await checkoutAuthClient(productIds[0] ?? ""),
      );
      const body = (await res.json().catch(() => null)) as {
        orderId?: string;
        orderUrl?: string;
        authorizationUrl?: string | null;
        error?: string;
        code?: string;
        totalKobo?: number;
      } | null;
      // An unpaid order at this private price already exists: pay that one.
      if (res.status === 409 && body?.code === "offer_order_open" && body.orderUrl) {
        setPlaceError(body.error ?? "Taking you to your order.");
        leaving = true;
        const next = body.orderUrl;
        setTimeout(() => window.location.assign(next), 1200);
        return;
      }
      if (res.status === 409 && body?.code === "total_changed" && body.totalKobo) {
        setNewTotalKobo(body.totalKobo);
        setPlaceError(body.error ?? "The total has changed. Check it before you pay.");
        quote.refresh();
        return;
      }
      if (!res.ok || !body?.orderUrl) {
        setPlaceError(body?.error ?? "Couldn't place your order. Try again.");
        return;
      }
      leaving = true;
      // Ids and the amount only: nothing the buyer typed.
      track(
        "order_placed",
        {
          store_id: storeId,
          order_id: body.orderId,
          product_ids: productIds,
          items_total_naira: itemsTotal,
        },
        { transport: "sendBeacon", send_instantly: true },
      );
      onOrderCreated?.();
      // Paystack's hosted page takes the payment and returns to the order page;
      // with no keys configured yet the order page itself is the next stop.
      window.location.assign(body.authorizationUrl ?? body.orderUrl);
    } catch {
      // The request never came back (signal dropped). Say so, rather than a
      // button that quietly resets.
      setPlaceError(
        "Couldn't reach Oakmonte. Check your connection, then check your orders before trying again.",
      );
    } finally {
      if (!leaving) setPlacing(false);
    }
  }

  return (
    <>
      {notOpen && (
        <p
          role="status"
          className="mt-6 rounded-2xl border border-page-ink/35 bg-page-ink/[0.06] px-4 py-3 text-[14px] leading-snug text-page-ink/80"
        >
          {notOpen}
        </p>
      )}
      <div
        // Leaving the form (keyboard put away) is the end of typing: no need
        // to wait out the pause.
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) void quote.checkNow();
        }}
      >
        <CheckoutFields form={form} onChange={change} wrong={wrong} emailOnFile={!!userEmail} />
      </div>

      <section className="mt-9 flex flex-col gap-3">
        <h2 className="text-[20px] font-semibold">Delivery</h2>
        {address && (
          <p className="text-[14px] leading-snug text-page-ink/70">
            To {address.formattedAddress || addressRequest(form).address}
          </p>
        )}
        {address?.addressCode === 0 && couriers && (
          <p className="text-[13px] leading-snug text-page-ink/60">
            We couldn&apos;t find this on the map. The seller delivers this order, so check
            it&apos;s written the way they&apos;d need it.
          </p>
        )}
        {working && (
          <div
            role="status"
            className="flex h-[62px] animate-pulse items-center rounded-2xl border border-page-ink/35 bg-page-ink/[0.06] px-4 text-[14px] text-page-ink/60"
          >
            {quote.checking ? "Checking your address…" : "Getting live delivery prices…"}
          </div>
        )}
        {!working && quote.error && (
          <div className="flex flex-col items-start gap-1">
            <p role="alert" className="text-[14px] leading-snug text-page-bad">
              {quote.error}
            </p>
            <button
              type="button"
              onClick={quote.refresh}
              className="py-1 text-[14px] font-medium text-page-ink/80 underline underline-offset-4"
            >
              Try again
            </button>
          </div>
        )}
        {!working && !quote.error && !couriers && (
          <p className="text-[14px] text-page-ink/55">
            {onNeedsChoice && quote.wanted
              ? "Pick your option at the top to see delivery prices."
              : "Prices show here once your address is filled in."}
          </p>
        )}
        {couriers && (
          <div className="flex flex-col gap-2">
            {couriers
              .filter((c) => courierListOpen || c === pick)
              .map((c) => (
                <button
                  key={c.serviceCode}
                  type="button"
                  aria-pressed={c === pick}
                  onClick={() => {
                    setTapped(c.serviceCode);
                    setCourierListOpen(false);
                  }}
                  className={`flex items-center justify-between rounded-2xl border-[1.5px] px-4 py-3.5 text-left ${
                    c === pick
                      ? "border-page-ink bg-page-ink/10"
                      : "border-page-ink/35 bg-page-ink/[0.04]"
                  }`}
                >
                  <span>
                    <span className="block text-[15px] font-medium">{c.name}</span>
                    {c.eta && <span className="block text-[13px] text-page-ink/55">{c.eta}</span>}
                  </span>
                  <span className="text-[15px]">{naira(c.price)}</span>
                </button>
              ))}
            {!courierListOpen && couriers.length > 1 && (
              <button
                type="button"
                onClick={() => setCourierListOpen(true)}
                className="self-start py-1 text-[14px] font-medium text-page-ink/70 underline underline-offset-4"
              >
                {couriers.length === 2
                  ? "1 other delivery option"
                  : `${couriers.length - 1} other delivery options`}
              </button>
            )}
            {/* A courier carries part of the bag and the seller the rest. */}
            {rates?.sellerPart && couriers.some((c) => c.serviceCode !== SELF_SERVICE_CODE) && (
              <p className="text-[13px] leading-snug text-page-ink/55">
                Each price includes {naira(rates.sellerPart.kobo / 100)} for the seller to deliver{" "}
                {rates.sellerPart.count === 1 ? "one piece" : `${rates.sellerPart.count} pieces`}{" "}
                themselves.
              </p>
            )}
          </div>
        )}
        {pick && itemsTotal != null && ownTotalKobo != null && totalKobo != null && (
          <div className="mt-1 flex flex-col gap-1 rounded-2xl bg-page-ink/[0.06] p-4 text-[15px]">
            <div className="flex justify-between text-page-ink/70">
              <span>{subtotalLabel}</span>
              <span>{naira(itemsTotal)}</span>
            </div>
            <div className="flex justify-between text-page-ink/70">
              <span>Delivery ({pick.name})</span>
              <span>{naira(pick.price)}</span>
            </div>
            {/* The lines above don't add up to what will be charged: say the gap. */}
            {totalKobo > ownTotalKobo && (
              <div className="flex justify-between text-page-ink/70">
                <span>Price change</span>
                <span>{naira((totalKobo - ownTotalKobo) / 100)}</span>
              </div>
            )}
            <div className="mt-1 flex justify-between border-t border-page-ink/30 pt-2 font-semibold">
              <span>Total</span>
              <span>{naira(totalKobo / 100)}</span>
            </div>
          </div>
        )}
        <button
          type="button"
          // Live even when something is missing: tapping it shows what.
          disabled={placing || !!blocked || working || (!!pick && rates?.requestToken == null)}
          onClick={tapPay}
          className="mt-1 h-14 rounded-2xl bg-page-ink text-[17px] font-semibold tabular-nums text-page disabled:opacity-40 active:scale-[0.98]"
        >
          {placing
            ? "Opening payment…"
            : totalKobo != null
              ? `Pay ${naira(totalKobo / 100)}`
              : "Pay"}
        </button>
        {blocked && <p className="text-[14px] text-page-ink/60">{blocked}</p>}
        {wrong.size > 0 && (
          <p className="text-[14px] text-page-bad">Fix the highlighted fields to pay.</p>
        )}
        {placeError && (
          <p role="alert" className="text-[14px] leading-snug text-page-bad">
            {placeError}
          </p>
        )}
        <p className="text-center text-[13px] text-page-ink/50">
          You&apos;ll pay securely on Paystack.
        </p>
      </section>
    </>
  );
}

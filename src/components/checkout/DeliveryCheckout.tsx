import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { SELF_SERVICE_CODE } from "@/lib/product-delivery";
import { checkoutAuthClient } from "@/lib/buyer-session";
import {
  dialCountries,
  dialCountry,
  isValidPhone,
  phoneCountryOf,
  phoneE164,
  phoneInput,
} from "@/lib/phone";
import { AddressAutocomplete, type PickedAddress } from "@/components/AddressAutocomplete";
import { ChevronDown, ChevronRight, LocateFixed } from "lucide-react";
import {
  allStatesReady,
  countryCodeForName,
  getCountries,
  getStates,
  loadAllStates,
  subscribeToStates,
} from "@/lib/region-data";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { authedFetch } from "@/lib/authed-fetch";
import {
  addressAt,
  getPosition,
  locationErrorMessage,
  placeLine1,
  type NearbyPlace,
} from "@/lib/current-location";
import { NearbyPlacesPicker } from "@/components/NearbyPlacesPicker";
import { ListPicker } from "./ListPicker";
import { checkoutAnalyticsId, track } from "@/lib/analytics";

/** What is being bought, in the shape /api/shipping/rates and /api/orders read
 *  (see parseOrderLines): one product from Buy Now, or one store's bag lines.
 *  Ids and counts only; the server prices everything. */
export type CheckoutLines =
  | { productId: string; variantId?: string; quantity?: number }
  | { items: { productId: string; variantId: string; quantity: number; offerId?: string }[] };

type Courier = {
  courierId: string;
  serviceCode: string;
  name: string;
  price: number;
  eta: string | null;
};

type Validated = {
  /** 0 when couriers couldn't find it: only the seller can deliver there. */
  addressCode: number;
  formattedAddress: string;
  lat: number | null;
  lng: number | null;
  /** Signed state/country of the address, for the seller's own delivery fee. */
  placeToken?: string | null;
};

// "12" or "Lekki" alone isn't an address a rider can use: it needs at least two
// spaced words, one with letters. A house number is common but not universal,
// so a missing one only nudges (see the hint under the field).
function addressLineOk(v: string) {
  const words = v.trim().split(/\s+/).filter(Boolean);
  return words.length >= 2 && /[a-zA-Z]/.test(v);
}

/** The name the buyer's sign-in gave us (Google, Apple, sign-up), read the
 *  way getDisplayNameFromUser in lib/auth.ts reads it. Copied, not imported:
 *  that module brings the whole sign-in flow into the storefront's checkout. */
function accountNameOf(meta: Record<string, unknown> | undefined): string | null {
  for (const candidate of [meta?.full_name, meta?.name]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return null;
}

/** The delivery half of checkout, shared by Buy Now (/checkout/$productId) and
 *  the bag (/checkout/cart): who and where (guest-friendly, validated through
 *  Shipbubble), live courier prices for that address, the totals, and placing
 *  the order. The page above it owns the summary of what's being bought. */
export function DeliveryCheckout({
  lines,
  storeId,
  offerId,
  subtotal,
  subtotalLabel,
  blockedReason,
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
  /** The order exists; called just before leaving for payment. */
  onOrderCreated?: () => void;
}) {
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  // After locating: places around the pin to pick from, the spot the
  // lookup named (it moves to line 2 on a pick), and the line 2 filled
  // automatically (so a pick never overwrites what the buyer typed).
  const [nearby, setNearby] = useState<NearbyPlace[]>([]);
  const [spot, setSpot] = useState("");
  const [autoLine2, setAutoLine2] = useState("");
  const [country, setCountry] = useState("Nigeria");
  const [countryCode, setCountryCode] = useState(() => countryCodeForName("Nigeria"));
  const [stateName, setStateName] = useState("");
  const [, setStateCode] = useState("");
  const [city, setCity] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [pickerOpen, setPickerOpen] = useState<"country" | "state" | "dial" | null>(null);
  // The phone's own country, apart from the address's: a buyer abroad can
  // send to Lagos, and a Lagos buyer can have a UK number.
  const [phoneCountry, setPhoneCountry] = useState("NG");
  const [showErrors, setShowErrors] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [validated, setValidated] = useState<Validated | null>(null);
  const [couriers, setCouriers] = useState<Courier[] | null>(null);
  // The seller's own delivery inside every option's price, when they deliver
  // some pieces themselves (product-delivery.ts); 0 when they don't.
  const [sellerPart, setSellerPart] = useState<{ kobo: number; count: number } | null>(null);
  const [ratesError, setRatesError] = useState("");
  const [requestToken, setRequestToken] = useState<string | null>(null);
  const [serverItemsKobo, setServerItemsKobo] = useState<number | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  // Once a courier is picked the others fold away; "Other delivery options"
  // opens the list again.
  const [courierListOpen, setCourierListOpen] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState("");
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

  // Effects compare by value, not identity: callers build `lines` inline.
  const linesKey = JSON.stringify(lines);

  // Once the store is known, so the seller's count can find it.
  useEffect(() => {
    if (!storeId) return;
    const l = JSON.parse(linesKey) as CheckoutLines;
    track("checkout_started", {
      store_id: storeId,
      product_ids: "productId" in l ? [l.productId] : l.items.map((i) => i.productId),
    });
  }, [linesKey, storeId]);

  useEffect(() => {
    void loadAllStates();
  }, []);
  const statesReady = useSyncExternalStore(subscribeToStates, allStatesReady, () => false);
  // Name and code together, so the search finds "44" as well as "United".
  const dialItems = useMemo(
    () => dialCountries().map((c) => ({ code: c.code, name: `${c.flag} ${c.name} +${c.dial}` })),
    [],
  );
  const countryItems = useMemo(
    () => [...getCountries()].sort((a, b) => a.name.localeCompare(b.name)),
    [],
  );
  const stateItems = useMemo(
    () => [...getStates(countryCode)].sort((a, b) => a.name.localeCompare(b.name)),
    // statesReady is a dep so the list refreshes when the full dataset lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [countryCode, statesReady],
  );

  // The email field is skipped only for a buyer checking out as their own
  // account (it's on file); an anonymous buyer -- a guest, or the seller
  // trying their own store -- is asked for one. A signed-in buyer's name is
  // filled in from their account too (Diadem, 2026-12-08), unless they've
  // already started typing; they can still change it for the courier.
  useEffect(() => {
    const productId = "productId" in lines ? lines.productId : (lines.items[0]?.productId ?? "");
    void checkoutAuthClient(productId)
      .then((client) => client.auth.getSession())
      .then(({ data }) => {
        const user = data.session?.user;
        if (!user || user.is_anonymous) {
          setUserEmail(null);
          return;
        }
        setUserEmail(user.email ?? null);
        const accountName = accountNameOf(user.user_metadata);
        if (accountName) setName((typed) => typed || accountName);
      })
      .catch(() => setUserEmail(null));
    // Once per checkout: the store doesn't change while the page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back from Paystack's page can restore this one from the back/forward
  // cache, frozen mid-"Placing order". Let the buyer try again.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setPlacing(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // A picked suggestion fills the whole address; the buyer can still edit it.
  function applyPicked(a: PickedAddress) {
    if (a.country) {
      const code = countryCodeForName(a.country);
      setCountry(a.country);
      setCountryCode(code);
      const match = a.state ? getStates(code).find((s) => s.name === a.state) : undefined;
      setStateName(a.state);
      setStateCode(match?.code ?? "");
    }
    setAddressLine(a.line1);
    if (a.city) setCity(a.city);
    if (a.postalCode) setPostalCode(a.postalCode);
    if (a.lat != null && a.lng != null) setCoords({ lat: a.lat, lng: a.lng });
  }

  // A place picked from the nearby list: its address on line 1, the precise
  // spot on line 2, and the GPS pin kept rather than the place's own point.
  function pickNearby(a: PickedAddress, p: NearbyPlace) {
    const line1 = placeLine1(p.name, a.line1);
    applyPicked({ ...a, line1, lat: null, lng: null });
    if (!addressLine2.trim() || addressLine2 === autoLine2) {
      const line2 = spot && !line1.includes(spot) ? spot : "";
      setAddressLine2(line2);
      setAutoLine2(line2);
    }
  }

  async function locateMe() {
    if (!("geolocation" in navigator)) {
      setError("Location isn't available on this device. Type your address instead.");
      return;
    }
    setError("");
    setLocating(true);
    try {
      const pos = await getPosition();
      const { latitude: lat, longitude: lng } = pos.coords;
      setCoords({ lat, lng });
      const body = await addressAt(lat, lng).catch(() => null);
      if (!body || (!body.line1 && !body.city && !body.state)) {
        setError("Got your location but no street name. Fill in your address below.");
      } else {
        if (body.country) {
          const code = countryCodeForName(body.country);
          setCountry(body.country);
          setCountryCode(code);
          const match = body.state ? getStates(code).find((s) => s.name === body.state) : undefined;
          setStateName(body.state ?? "");
          setStateCode(match?.code ?? "");
        }
        if (body.line1) setAddressLine(body.line1);
        if (body.line2) {
          setAddressLine2(body.line2);
          setAutoLine2(body.line2);
        }
        setNearby(body.nearby ?? []);
        setSpot(body.line1 ?? "");
        if (body.city) setCity(body.city);
        if (body.postalCode) setPostalCode(body.postalCode);
        if (!body.line1) setError("Check the details below and add your street and house number.");
      }
    } catch (e) {
      setError(locationErrorMessage(e));
    } finally {
      setLocating(false);
    }
  }

  async function confirmAddress() {
    setError("");
    setShowErrors(true);
    if (
      name.trim().split(/\s+/).filter(Boolean).length < 2 ||
      !phoneOk ||
      !addressLineOk(addressLine) ||
      !country.trim() ||
      !stateName.trim() ||
      // No postal code: most Nigerian buyers don't know theirs, and
      // Shipbubble finds the address from street, city and state anyway.
      !city.trim() ||
      (!userEmail && email.trim() !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
    ) {
      setError("Fix the highlighted fields.");
      return;
    }
    setChecking(true);
    try {
      const res = await authedFetch("/api/shipping/address", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phoneToSend,
          countryCode,
          email: email.trim(),
          address: fullAddress,
          state: stateName,
          country,
          looseAddress: [addressLine, city, stateName, country]
            .map((x) => x.trim())
            .filter(Boolean)
            .join(", "),
          lat: coords?.lat,
          lng: coords?.lng,
        }),
      });
      const body = (await res.json().catch(() => null)) as (Validated & { error?: string }) | null;
      if (!res.ok || body?.addressCode == null) {
        setError(body?.error ?? "We couldn't check that address. Try again.");
        return;
      }
      setValidated(body);
    } finally {
      setChecking(false);
    }
  }

  // Prices come back for the validated address; re-run if it, or what's being
  // bought, changes.
  useEffect(() => {
    if (!validated) {
      setCouriers(null);
      setChosen(null);
      return;
    }
    let cancelled = false;
    setCouriers(null);
    setSellerPart(null);
    setRatesError("");
    setServerItemsKobo(null);
    void (async () => {
      try {
        const res = await fetch("/api/shipping/rates", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(JSON.parse(linesKey) as CheckoutLines),
            addressCode: validated.addressCode,
            // For the seller's own delivery fee: within their state or not.
            placeToken: validated.placeToken,
          }),
        });
        const body = (await res.json().catch(() => null)) as {
          couriers?: Courier[];
          requestToken?: string;
          itemsTotalKobo?: number;
          sellerDeliveryKobo?: number;
          selfDeliveredCount?: number;
          error?: string;
        } | null;
        if (cancelled) return;
        if (!res.ok || !body?.couriers) {
          // An address couriers can't find, for an order they'd carry: back to
          // the form, where it can be fixed.
          if (res.status === 422 && validated.addressCode === 0) {
            setValidated(null);
            setError(body?.error ?? "We couldn't find that address.");
            return;
          }
          setRatesError(body?.error ?? "Couldn't get delivery prices.");
          return;
        }
        setCouriers(body.couriers);
        setRequestToken(body.requestToken ?? null);
        setSellerPart(
          body.sellerDeliveryKobo
            ? { kobo: body.sellerDeliveryKobo, count: body.selfDeliveredCount ?? 0 }
            : null,
        );
        setServerItemsKobo(typeof body.itemsTotalKobo === "number" ? body.itemsTotalKobo : null);
        const cheapest = [...body.couriers].sort((a, b) => a.price - b.price)[0];
        setChosen(cheapest ? cheapest.serviceCode : null);
      } catch {
        if (!cancelled) setRatesError("Couldn't get delivery prices.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [validated, linesKey]);

  const phoneOk = isValidPhone(phone, phoneCountry);
  // A number typed with its own +code shows that country in the picker.
  const shownDial = dialCountry(phoneCountryOf(phone, phoneCountry) ?? phoneCountry);
  // Sent in full international form, so the server can check it whatever
  // country the address is in.
  const phoneToSend = phoneE164(phone, phoneCountry) ?? phone.trim();
  // Said as soon as there are enough digits to judge, not only on Continue:
  // a 20-digit number shouldn't sit there looking accepted.
  const phoneWrong = !phoneOk && (showErrors || phone.replace(/\D/g, "").length >= 11);
  const fullAddress = [addressLine, addressLine2, city, stateName, postalCode, country]
    .map((p) => p.trim())
    .filter(Boolean)
    .join(", ");
  const bad = (cond: boolean) => (showErrors && cond ? "!border-red-400/70" : "");
  async function placeOrder() {
    if (!validated || !pick || blocked) return;
    setPlaceError("");
    setPlacing(true);
    // Stays "placing" once the order exists: the page is on its way out, and a
    // second tap in that gap would create a second order.
    let leaving = false;
    try {
      // As the storefront's buyer (anonymous for a guest or the seller trying
      // their own store), so an offer accepted for that buyer is honoured.
      const productId = "productId" in lines ? lines.productId : (lines.items[0]?.productId ?? "");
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
            serviceCode: pick.serviceCode,
            addressCode: validated.addressCode,
            name: name.trim(),
            phone: phoneToSend,
            countryCode,
            email: email.trim(),
            address: validated.formattedAddress || fullAddress,
            placeToken: validated.placeToken,
            lat: validated.lat,
            lng: validated.lng,
          }),
        },
        await checkoutAuthClient(productId),
      );
      const body = (await res.json().catch(() => null)) as {
        orderId?: string;
        orderUrl?: string;
        authorizationUrl?: string | null;
        error?: string;
        code?: string;
      } | null;
      // An unpaid order at this private price already exists: pay that one.
      if (res.status === 409 && body?.code === "offer_order_open" && body.orderUrl) {
        setPlaceError(body.error ?? "Taking you to your order.");
        leaving = true;
        const to = body.orderUrl;
        setTimeout(() => window.location.assign(to), 1200);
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
          product_ids:
            "productId" in lines ? [lines.productId] : lines.items.map((i) => i.productId),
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

  const pick = couriers?.find((c) => c.serviceCode === chosen) ?? null;
  const itemsTotal =
    subtotal == null
      ? null
      : // The rates' total is at listed prices; an agreed price (Buy Now's
        // offer, or a bag line's private price) is only known here.
        serverItemsKobo != null &&
          !offerId &&
          !("items" in lines && lines.items.some((i) => i.offerId))
        ? serverItemsKobo / 100
        : subtotal;

  const field =
    "w-full rounded-2xl border border-white/35 bg-white/[0.06] px-4 py-3.5 text-[16px] text-white outline-none placeholder:text-white/35 focus:border-[#2151f5]";

  return (
    <>
      {notOpen && (
        <p
          role="status"
          className="mt-6 rounded-2xl border border-white/35 bg-white/[0.06] px-4 py-3 text-[14px] leading-snug text-white/80"
        >
          {notOpen}
        </p>
      )}
      {!validated && (
        <div className="mt-6 flex flex-col gap-3">
          <h2 className="text-[20px] font-semibold">Where should we deliver?</h2>
          <input
            className={`${field} ${bad(name.trim().split(/\s+/).filter(Boolean).length < 2)}`}
            placeholder="Full name (first and last), for the courier"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {!userEmail && (
            <input
              className={`${field} ${bad(email.trim() !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))}`}
              placeholder="Email (optional, for order updates)"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPickerOpen("dial")}
              aria-label={`Phone country: ${shownDial.name} +${shownDial.dial}. Change`}
              className={`flex shrink-0 items-center gap-1.5 rounded-2xl border border-white/35 bg-white/[0.06] px-3.5 text-[16px] active:scale-[0.98] ${phoneWrong ? "!border-red-400/70" : ""}`}
            >
              <span aria-hidden className="text-[20px] leading-none">
                {shownDial.flag}
              </span>
              <span className="tabular-nums">+{shownDial.dial}</span>
              <ChevronDown size={16} className="text-white/55" />
            </button>
            <input
              className={`${field} min-w-0 flex-1 ${phoneWrong ? "!border-red-400/70" : ""}`}
              placeholder="Phone number"
              type="tel"
              autoComplete="tel"
              inputMode="tel"
              value={phone}
              maxLength={20}
              onChange={(e) => setPhone(phoneInput(e.target.value))}
            />
          </div>
          {phoneWrong && (
            <p className="-mt-1 text-[13px] text-red-400">
              {shownDial.code === "NG"
                ? "Enter a Nigerian mobile number, like 0803 123 4567. For another country's number, tap +234."
                : `Enter a ${shownDial.name} mobile number, or tap +${shownDial.dial} to change country.`}
            </p>
          )}
          <div className="my-7 flex items-center gap-3">
            <div className="h-px flex-1 bg-white/30" />
            <span className="text-[13px] font-semibold uppercase tracking-[0.14em] text-white/70">
              Address
            </span>
            <div className="h-px flex-1 bg-white/30" />
          </div>
          {/* Diadem, 2026-12-08: these two are taller than the fields (the
              location button narrower and tallest), and set apart from the
              address fields below, so they read as shortcuts, not as fields. */}
          <div className="mb-5 flex flex-col gap-3">
            <button
              type="button"
              onClick={() => void locateMe()}
              disabled={locating}
              className="flex h-16 items-center justify-center gap-2 self-center rounded-2xl border border-white/40 px-8 text-[15px] disabled:opacity-60 active:scale-[0.98]"
            >
              <LocateFixed size={18} className="text-[#8ea6ff]" />
              {locating ? "Finding you…" : "Use my current location"}
            </button>
            {nearby.length > 0 && <NearbyPlacesPicker places={nearby} onPick={pickNearby} />}
          </div>
          <AddressAutocomplete
            className={`${field} w-full ${bad(!addressLineOk(addressLine))}`}
            placeholder="Address line 1"
            value={addressLine}
            onChange={setAddressLine}
            onPick={applyPicked}
            regionCode={countryCode || undefined}
          />
          {showErrors && !addressLineOk(addressLine) && (
            <p className="-mt-1 text-[13px] text-red-400">
              Enter your street address, like &ldquo;12 Allen Avenue&rdquo;: house number and street
              name, separated by spaces.
            </p>
          )}
          {addressLineOk(addressLine) && !/\d/.test(addressLine) && (
            <p className="-mt-1 text-[13px] text-white/50">
              No house number? That&apos;s fine if your address doesn&apos;t have one.
            </p>
          )}
          <input
            className={field}
            placeholder="Address line 2: apartment, landmark (optional)"
            autoComplete="address-line2"
            value={addressLine2}
            onChange={(e) => setAddressLine2(e.target.value)}
          />
          <button
            type="button"
            onClick={() => setPickerOpen("country")}
            className={`${field} flex items-center justify-between text-left ${bad(!country.trim())}`}
          >
            <span className={country ? "" : "text-white/35"}>{country || "Country"}</span>
            <ChevronRight size={16} className="text-white/40" />
          </button>
          <button
            type="button"
            onClick={() => countryCode && setPickerOpen("state")}
            disabled={!countryCode}
            className={`${field} flex items-center justify-between text-left disabled:opacity-50 ${bad(!stateName.trim())}`}
          >
            <span className={stateName ? "" : "text-white/35"}>
              {stateName || "State/Province/Region"}
            </span>
            <ChevronRight size={16} className="text-white/40" />
          </button>
          <input
            className={`${field} ${bad(!city.trim())}`}
            placeholder="City"
            autoComplete="address-level2"
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
          <input
            className={field}
            placeholder="ZIP/Postal code (optional)"
            autoComplete="postal-code"
            value={postalCode}
            onChange={(e) => setPostalCode(e.target.value)}
          />
          {pickerOpen === "country" && (
            <ListPicker
              title="Country"
              items={countryItems}
              onSelect={(item) => {
                setCountry(item.name);
                setCountryCode(item.code);
                setStateName("");
                setStateCode("");
                setPickerOpen(null);
              }}
              onClose={() => setPickerOpen(null)}
            />
          )}
          {pickerOpen === "dial" && (
            <ListPicker
              title="Phone country"
              items={dialItems}
              onSelect={(item) => {
                setPhoneCountry(item.code);
                // A +code typed for the old country would overrule the pick.
                if (phone.trim().startsWith("+")) setPhone("");
                setPickerOpen(null);
              }}
              onClose={() => setPickerOpen(null)}
            />
          )}
          {pickerOpen === "state" && (
            <ListPicker
              title="State/Province/Region"
              items={stateItems}
              allowCustom
              onSelect={(item) => {
                setStateName(item.name);
                setStateCode(item.code);
                setPickerOpen(null);
              }}
              onClose={() => setPickerOpen(null)}
            />
          )}
          {error && <p className="text-[14px] text-red-400">{error}</p>}
          <button
            type="button"
            onClick={() => void confirmAddress()}
            disabled={checking}
            className="mt-1 h-14 rounded-2xl bg-[#2151f5] text-[17px] font-semibold text-white disabled:opacity-60 active:scale-[0.98]"
          >
            {checking ? "Checking address…" : "Continue"}
          </button>
        </div>
      )}

      {validated && (
        <div className="mt-6 flex flex-col gap-3">
          <h2 className="text-[20px] font-semibold">Delivering to</h2>
          <div className="rounded-2xl bg-white/[0.06] p-4 text-[15px]">
            <p className="font-medium">{name}</p>
            <p className="text-white/60">{phone}</p>
            <p className="mt-2 text-white/80">{validated.formattedAddress}</p>
            {validated.addressCode === 0 && couriers && (
              <p className="mt-2 text-[13px] leading-snug text-white/60">
                We couldn&apos;t find this on the map. The seller delivers this order, so check
                it&apos;s written the way they&apos;d need it.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setValidated(null)}
            className="h-12 rounded-2xl border border-white/40 text-[15px] active:scale-[0.98]"
          >
            Change address
          </button>
          <h2 className="mt-3 text-[20px] font-semibold">Delivery</h2>
          {couriers === null && !ratesError && (
            <p className="text-[14px] text-white/55">Getting live delivery prices…</p>
          )}
          {ratesError && <p className="text-[14px] text-red-400">{ratesError}</p>}
          {couriers && (
            <div className="flex flex-col gap-2">
              {[...couriers]
                .sort((a, b) => a.price - b.price)
                .filter((c) => courierListOpen || !pick || c.serviceCode === chosen)
                .map((c) => (
                  <button
                    key={c.serviceCode}
                    type="button"
                    onClick={() => {
                      setChosen(c.serviceCode);
                      setCourierListOpen(false);
                    }}
                    className={`flex items-center justify-between rounded-2xl border-[1.5px] px-4 py-3.5 text-left ${
                      chosen === c.serviceCode
                        ? "border-[#2151f5] bg-[#2151f5]/15"
                        : "border-white/35 bg-white/[0.04]"
                    }`}
                  >
                    <span>
                      <span className="block text-[15px] font-medium">{c.name}</span>
                      {c.eta && <span className="block text-[13px] text-white/55">{c.eta}</span>}
                    </span>
                    <span className="text-[15px]">₦{c.price.toLocaleString()}</span>
                  </button>
                ))}
              {!courierListOpen && pick && couriers.length > 1 && (
                <button
                  type="button"
                  onClick={() => setCourierListOpen(true)}
                  className="self-start py-1 text-[14px] font-medium text-white/70 underline underline-offset-4"
                >
                  {couriers.length === 2
                    ? "1 other delivery option"
                    : `${couriers.length - 1} other delivery options`}
                </button>
              )}
              {/* A courier carries part of the bag and the seller the rest. */}
              {sellerPart && couriers.some((c) => c.serviceCode !== SELF_SERVICE_CODE) && (
                <p className="text-[13px] leading-snug text-white/55">
                  Each price includes ₦{(sellerPart.kobo / 100).toLocaleString()} for the seller to
                  deliver {sellerPart.count === 1 ? "one piece" : `${sellerPart.count} pieces`}{" "}
                  themselves.
                </p>
              )}
            </div>
          )}
          {pick && itemsTotal != null && (
            <div className="mt-1 flex flex-col gap-1 rounded-2xl bg-white/[0.06] p-4 text-[15px]">
              <div className="flex justify-between text-white/70">
                <span>{subtotalLabel}</span>
                <span>₦{itemsTotal.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-white/70">
                <span>Delivery ({pick.name})</span>
                <span>₦{pick.price.toLocaleString()}</span>
              </div>
              <div className="mt-1 flex justify-between border-t border-white/30 pt-2 font-semibold">
                <span>Total</span>
                <span>₦{(itemsTotal + pick.price).toLocaleString()}</span>
              </div>
            </div>
          )}
          <button
            type="button"
            disabled={!pick || requestToken === null || placing || !!blocked}
            onClick={() => void placeOrder()}
            className="mt-1 h-14 rounded-2xl bg-[#2151f5] text-[17px] font-semibold text-white disabled:opacity-40 active:scale-[0.98]"
          >
            {placing ? "Placing order…" : "Place order and pay"}
          </button>
          {blocked && <p className="text-[14px] text-white/60">{blocked}</p>}
          {placeError && <p className="text-[14px] text-red-400">{placeError}</p>}
        </div>
      )}
    </>
  );
}

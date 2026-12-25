import { useCallback, useEffect, useRef, useState } from "react";
import { authedFetch } from "@/lib/authed-fetch";
import { addressKey, addressRequest, type CheckoutForm } from "@/lib/checkout-form";

export type Courier = {
  courierId: string;
  serviceCode: string;
  name: string;
  price: number;
  eta: string | null;
};

export type CheckedAddress = {
  /** 0 when couriers couldn't find it: only the seller can deliver there. */
  addressCode: number;
  formattedAddress: string;
  lat: number | null;
  lng: number | null;
  /** Signed state/country of the address, for the seller's own delivery fee. */
  placeToken?: string | null;
};

type Rates = {
  /** Cheapest first. */
  couriers: Courier[];
  requestToken: string | null;
  itemsKobo: number | null;
  /** The seller's own delivery inside every option's price, when they deliver
   *  some pieces themselves (product-delivery.ts); null when they don't. */
  sellerPart: { kobo: number; count: number } | null;
};

type Answer = { asked: string; address: CheckedAddress | null; error: string };

/** How long after the last keystroke a finished address is checked. Each check
 *  is a courier call with a per-minute limit, so not on every letter. */
const TYPING_PAUSE_MS = 1500;

/** Delivery prices that look after themselves: once the form is complete the
 *  address is checked, then priced, with no button to press. Editing anything
 *  the courier holds drops the price until the new address has one. */
export function useDeliveryQuote({
  form,
  complete,
  linesKey,
  paused,
}: {
  form: CheckoutForm;
  complete: boolean;
  /** What is being bought, as JSON (compared by value). */
  linesKey: string;
  /** The buyer still has a size to choose: check the address, price nothing. */
  paused: boolean;
}) {
  /** The complete address this is all about; null while the form isn't. */
  const wanted = complete ? addressKey(form) : null;
  const latest = useRef({ wanted, form });
  latest.current = { wanted, form };
  // Answers already asked for: undoing an edit is instant.
  const known = useRef(new Map<string, CheckedAddress>());
  const asking = useRef<string | null>(null);
  const [checkingFor, setCheckingFor] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const current = wanted && answer?.asked === wanted ? answer : null;
  const address = current?.address ?? null;

  const checkNow = useCallback(async () => {
    const { wanted: want, form: f } = latest.current;
    if (!want || asking.current === want) return;
    const before = known.current.get(want);
    if (before) {
      setAnswer((a) =>
        a?.asked === want && a.address ? a : { asked: want, address: before, error: "" },
      );
      return;
    }
    asking.current = want;
    setCheckingFor(want);
    let found: CheckedAddress | null = null;
    let error = "";
    try {
      const res = await authedFetch("/api/shipping/address", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(addressRequest(f)),
      });
      const body = (await res.json().catch(() => null)) as
        | (CheckedAddress & { error?: string })
        | null;
      if (res.ok && body?.addressCode != null) found = body;
      else error = body?.error ?? "We couldn't check that address. Try again.";
    } catch {
      error = "Couldn't reach Oakmonte. Check your connection and try again.";
    }
    if (found) known.current.set(want, found);
    if (asking.current === want) {
      asking.current = null;
      setCheckingFor(null);
    }
    // The form moved on while this was away: its own check is coming.
    if (latest.current.wanted === want) setAnswer({ asked: want, address: found, error });
  }, []);

  useEffect(() => {
    if (!wanted) return;
    // A picker or a restored draft finished it, not the keyboard: no pause.
    const typing = document.activeElement instanceof HTMLInputElement;
    const wait = typing && !known.current.has(wanted) ? TYPING_PAUSE_MS : 0;
    const t = setTimeout(() => void checkNow(), wait);
    return () => clearTimeout(t);
  }, [wanted, checkNow]);

  const [rates, setRates] = useState<Rates | null>(null);
  const [ratesError, setRatesError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setRates(null);
    setRatesError("");
    if (!address || paused) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/shipping/rates", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(JSON.parse(linesKey) as object),
            addressCode: address.addressCode,
            // For the seller's own delivery fee: within their state or not.
            placeToken: address.placeToken,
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
          setRatesError(body?.error ?? "Couldn't get delivery prices.");
          return;
        }
        setRates({
          couriers: [...body.couriers].sort((a, b) => a.price - b.price),
          requestToken: body.requestToken ?? null,
          itemsKobo: typeof body.itemsTotalKobo === "number" ? body.itemsTotalKobo : null,
          sellerPart: body.sellerDeliveryKobo
            ? { kobo: body.sellerDeliveryKobo, count: body.selfDeliveredCount ?? 0 }
            : null,
        });
      } catch {
        if (!cancelled) setRatesError("Couldn't get delivery prices.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address, linesKey, paused, attempt]);

  /** Ask again: after an error, or when a price turned out to be stale. */
  const refresh = useCallback(() => {
    const { wanted: want } = latest.current;
    if (want && known.current.has(want)) setAttempt((n) => n + 1);
    else void checkNow();
  }, [checkNow]);

  return {
    wanted,
    address,
    rates,
    error: current?.error || ratesError,
    checking: !!wanted && checkingFor === wanted,
    pricing: !!address && !paused && !rates && !ratesError,
    checkNow,
    refresh,
  };
}

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { groupByStore, useCart } from "@/lib/cart";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { isNativeApp } from "@/lib/native/platform";
import { formatNaira } from "@/lib/pricing-fees";
import { AppHeader, Notice } from "./ui";

const endpoint = "https://oakmonte-git-sellers-only-test-sudo-50b8.vercel.app/api/checkout/status";
type Receipt = { reference: string; proof: string; total: number; url: string };

async function request<T>(body: object): Promise<T> {
  const { data } = await supabase.auth.getSession();
  if (!data.session?.user.email || data.session.user.is_anonymous)
    throw new Error("Sign in under My store to test checkout.");
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error(
      "The Oakmonte test server couldn’t be reached. Check your connection or deployment access.",
    );
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "The test server is unavailable.");
  return result as T;
}

function paymentUrl(value: string) {
  const url = new URL(value);
  if (url.origin !== "https://checkout.paystack.com" || url.username || url.password)
    throw new Error("The test server returned an invalid Paystack page.");
  return url.href;
}

export function Checkout({ storeId }: { storeId?: string }) {
  const group = groupByStore(useCart()).find((entry) => entry.storeId === storeId);
  const items = group?.items.map(({ productId, variantId, quantity }) => ({
    productId,
    variantId,
    quantity,
  }));
  const storageKey = `oak-android-test-payment-${storeId}`;
  const [receipt, setReceipt] = useState<Receipt | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(storageKey) || "null");
    } catch {
      return null;
    }
  });
  const [working, setWorking] = useState(false);
  const [paid, setPaid] = useState<number | null>(null);
  const [error, setError] = useState("");
  const quote = useQuery({
    queryKey: ["android-test-quote", items],
    enabled: Boolean(items?.length && !receipt && paid === null),
    staleTime: 0,
    queryFn: () => request<{ total: number }>({ action: "quote", items }),
  });

  async function openPayment(existing?: Receipt) {
    if (working || (!existing && !quote.data)) return;
    setWorking(true);
    setError("");
    try {
      const next =
        existing ?? (await request<Receipt>({ action: "start", items, total: quote.data?.total }));
      const url = paymentUrl(next.url);
      setReceipt(next);
      sessionStorage.setItem(storageKey, JSON.stringify(next));
      if (isNativeApp()) {
        const { Browser } = await import("@capacitor/browser");
        await Browser.open({ url });
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t open test checkout.");
      await quote.refetch();
    } finally {
      setWorking(false);
    }
  }

  async function verify() {
    if (!receipt || working) return;
    setWorking(true);
    setError("");
    try {
      const result = await request<{ paid: boolean; total: number }>({
        action: "verify",
        reference: receipt.reference,
        total: receipt.total,
        proof: receipt.proof,
      });
      if (!result.paid) {
        setError("Paystack hasn’t confirmed the test payment yet.");
        return;
      }
      sessionStorage.removeItem(storageKey);
      setPaid(result.total);
      setReceipt(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t verify test payment.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <AppHeader title="Test checkout" back="#/bag" />
      <section className="panel form">
        <h2>{group?.storeName || "Paystack sandbox"}</h2>
        <p>
          Use a Paystack test card. This checkout tests payment only and leaves your bag intact.
        </p>
        {paid !== null ? (
          <Notice title="Test payment confirmed">{formatNaira(paid / 100)}</Notice>
        ) : receipt ? (
          <>
            <strong>{formatNaira(receipt.total / 100)}</strong>
            <button className="button" disabled={working} onClick={() => void verify()}>
              Check payment
            </button>
            <button
              className="button secondary"
              disabled={working}
              onClick={() => void openPayment(receipt)}
            >
              Reopen Paystack
            </button>
            <button
              className="text-button"
              disabled={working}
              onClick={() => {
                sessionStorage.removeItem(storageKey);
                setReceipt(null);
                setError("");
              }}
            >
              Discard test payment
            </button>
          </>
        ) : !items?.length ? (
          <Notice title="Your bag is empty" />
        ) : quote.isError ? (
          <Notice title={quote.error.message} retry={() => void quote.refetch()} />
        ) : quote.data ? (
          <>
            <strong>{formatNaira(quote.data.total / 100)}</strong>
            <button
              className="button"
              disabled={working || quote.isFetching}
              onClick={() => void openPayment()}
            >
              {working ? "Opening Paystack…" : "Pay with test card"}
            </button>
          </>
        ) : (
          <p>Getting test total…</p>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </section>
    </>
  );
}

import { useState, type FormEvent } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import logoO from "@/assets/logo-o.png";
import { RIDER_CSS, riderHead } from "@/components/rider/rider-style";
import { readOrderNumber } from "@/lib/delivery-code";

// oakmonte.store/rider: for a rider who has no link. They type the order
// number (the 8 characters on the seller's order, like #6A4F81D5) and land on
// that order's rider page, /rider/<key>, where the pickup PIN and the buyer's
// code work as usual (api.rider-lookup.ts).
export const Route = createFileRoute("/rider/")({
  head: () => riderHead("Deliver an order — Oakmonte"),
  component: RiderStart,
});

function RiderStart() {
  const navigate = useNavigate();
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const orderNumber = readOrderNumber(value);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!orderNumber || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/rider-lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order: orderNumber }),
      });
      const body = (await res.json().catch(() => null)) as { key?: string } | null;
      if (res.ok && body?.key) {
        await navigate({ to: "/rider/$key", params: { key: body.key } });
        return;
      }
      setError(
        res.status === 404
          ? "We can't find a delivery with that order number. Check it with the seller, or ask them for the rider link."
          : "Couldn't check that order. Try again.",
      );
    } catch {
      setError("Couldn't reach Oakmonte. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="oak-rider">
      <style>{RIDER_CSS}</style>
      <div className="oak-rider-grid" aria-hidden />

      <div className="oak-rider-inner">
        <header className="oak-rider-mark">
          <img src={logoO} alt="Oakmonte" />
          <span className="oak-rider-word">akmonte</span>
        </header>

        <h1 className="oak-rider-title">
          Deliver an <em>order.</em>
        </h1>

        <form onSubmit={(e) => void submit(e)} className="oak-rider-form">
          <p className="oak-rider-prompt">
            Enter the order number the seller gave you. It&apos;s 8 characters, like 6A4F81D5.
          </p>
          <input
            value={value}
            onChange={(e) => {
              setValue(e.target.value.toUpperCase().slice(0, 12));
              setError(null);
            }}
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            aria-label="Order number"
            placeholder="#00000000"
            className="oak-rider-code oak-rider-code-order"
          />
          {error && <p className="oak-rider-error">{error}</p>}
          <button type="submit" disabled={!orderNumber || sending} className="oak-rider-pill">
            {sending ? "Finding…" : "Find order"}
          </button>
          <p className="oak-rider-foot">
            Next you&apos;ll enter the seller&apos;s pickup PIN when you collect it, then the
            buyer&apos;s code at their door.
          </p>
        </form>
      </div>
    </main>
  );
}

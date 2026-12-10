import { useEffect, useRef, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2 } from "lucide-react";
import logoO from "@/assets/logo-o.png";
import { RIDER_CSS, riderHead } from "@/components/rider/rider-style";
import { CODE_LENGTH, formatCode } from "@/lib/delivery-code";

// oakmonte.store/rider: the one page every rider uses (delivery-code.ts).
//   Collect -- at the seller's, type the 6-digit pickup PIN they give you
//              with the parcel. That records the pickup and ties the order
//              to this phone.
//   Deliver -- at the door, on the same phone, type the 6-digit code the
//              buyer reads out. That marks it delivered and pays the seller.
// No link and no sign-in, and the page never shows anything about the order:
// not the store, not the items.
export const Route = createFileRoute("/rider/")({
  head: () => riderHead("Rider — Oakmonte"),
  component: RiderPage,
});

type Mode = "collect" | "deliver";

const MODES = {
  collect: {
    tab: "Collect",
    lead: "Collect the",
    em: "order.",
    prompt: "At the seller's, enter the 6-digit pickup PIN they give you with the parcel.",
    label: "Pickup PIN",
    button: "Confirm pickup",
    footnote: "The seller gives you this PIN with the parcel. It shows you've got the right one.",
  },
  deliver: {
    tab: "Deliver",
    lead: "Confirm",
    em: "delivery.",
    prompt: "Hand the order to the buyer, then ask them for their 6-digit delivery code.",
    label: "Delivery code",
    button: "Confirm delivery",
    footnote: "Only the buyer has this code. It's how Oakmonte knows the order reached them.",
  },
} as const;

/** What the server said, for the rider: right code but the wrong moment. */
const STATE_NOTES: Record<string, string> = {
  collect:
    "That order hasn't been collected yet. Tap Collect and enter the seller's pickup PIN first.",
  ready:
    "That order doesn't need a pickup PIN now. Tap Deliver and enter the buyer's code at their door.",
  not_sent: "That order isn't ready for pickup yet. Ask the seller to check their order page.",
  done: "That order is already delivered. Nothing more to do.",
  closed: "Don't deliver that order: it was cancelled or refunded. Take it back to the seller.",
  disputed:
    "The buyer reported a problem with that order. Oakmonte is sorting it out with the seller.",
  no_pickup:
    "This phone hasn't collected an order that's still out. Tap Collect and enter the seller's pickup PIN on this phone first.",
  limited: "Too many wrong codes. Try again in an hour.",
  busy: "Couldn't check that code. Try again.",
};

function RiderPage() {
  const [mode, setMode] = useState<Mode>("collect");
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Mode | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const m = MODES[mode];
  const digits = code.replace(/\D/g, "");

  // A fresh code box on every switch, ready to type into.
  useEffect(() => {
    if (!done) input.current?.focus();
  }, [mode, done]);

  function pick(next: Mode) {
    setMode(next);
    setCode("");
    setError(null);
    setDone(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (digits.length !== CODE_LENGTH || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/rider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, code: digits }),
      });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        state?: string;
        triesLeft?: number | null;
      } | null;
      if (res.ok && body?.ok) {
        setCode("");
        setDone(mode);
        return;
      }
      if (body?.state === "wrong") {
        const left = body.triesLeft ?? 0;
        setError(
          `That ${mode === "collect" ? "PIN" : "code"} isn't right. ${
            left === 1 ? "1 try" : `${left} tries`
          } left this hour.`,
        );
        setCode("");
        return;
      }
      setError(STATE_NOTES[body?.state ?? "busy"] ?? STATE_NOTES.busy);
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

        <div className="oak-rider-steps" role="tablist" aria-label="Collect or deliver">
          {(["collect", "deliver"] as const).map((k, i) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={mode === k}
              onClick={() => pick(k)}
              className={`oak-rider-step${mode === k ? " is-on" : ""}`}
            >
              <span className="oak-rider-step-dot">{i + 1}</span>
              {MODES[k].tab}
            </button>
          ))}
        </div>

        <h1 className="oak-rider-title">
          {m.lead} <em>{m.em}</em>
        </h1>

        {done ? (
          <section className="oak-rider-result" role="status">
            <span className="oak-rider-tick">
              <CheckCircle2 size={30} />
            </span>
            <p className="oak-rider-result-title">
              {done === "collect" ? "Pickup confirmed" : "Delivered"}
            </p>
            <p className="oak-rider-muted">
              {done === "collect"
                ? "Now take it to the buyer. At their door, tap Deliver and enter their code."
                : "This order is confirmed. Thank you!"}
            </p>
            <button
              type="button"
              onClick={() => (done === "collect" ? pick("deliver") : pick(mode))}
              className="oak-rider-pill-ghost mt-3"
            >
              {done === "collect" ? "Go to Deliver" : "Enter another code"}
            </button>
          </section>
        ) : (
          <form key={mode} onSubmit={(e) => void submit(e)} className="oak-rider-form">
            <p className="oak-rider-prompt">{m.prompt}</p>
            <input
              ref={input}
              value={code}
              onChange={(e) => {
                setCode(formatCode(e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH)));
                setError(null);
              }}
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label={m.label}
              placeholder="000 000"
              className="oak-rider-code"
            />
            {error && <p className="oak-rider-error">{error}</p>}
            <button
              type="submit"
              disabled={digits.length !== CODE_LENGTH || sending}
              className="oak-rider-pill"
            >
              {sending ? "Checking…" : m.button}
            </button>
            <p className="oak-rider-foot">{m.footnote}</p>
          </form>
        )}
      </div>
    </main>
  );
}

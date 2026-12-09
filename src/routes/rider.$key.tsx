import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2 } from "lucide-react";
import logoO from "@/assets/logo-o.png";

// The rider link, /rider/<key> (delivery-code.ts), in two steps for a
// courier's rider:
//   1. Collect: at the seller's, the rider types the 4-digit pickup PIN the
//      seller gives them with the parcel. That records the pickup.
//   2. Deliver: at the door, the rider types the 6-digit code the buyer reads
//      out. That marks the order delivered and pays the seller.
// A seller handing it over themselves starts at step 2. No sign-in, no buyer
// details: the page shows only enough (the store, what's in the parcel) to
// know it's the right link.
export const Route = createFileRoute("/rider/$key")({
  head: () => ({
    meta: [
      { title: "Confirm delivery — Oakmonte" },
      { name: "robots", content: "noindex, nofollow" },
      // White like the landing page it's dressed after (surface.ts).
      { name: "theme-color", content: "#ffffff" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Manrope:wght@400;500;600;700;800&display=swap",
      },
    ],
  }),
  component: RiderPage,
});

type State =
  | "collect"
  | "collect_locked"
  | "ready"
  | "done"
  | "not_sent"
  | "closed"
  | "disputed"
  | "locked";

/** The two states with something to type, and what each takes. */
const STEPS = {
  collect: {
    step: "pickup",
    length: 4,
    lead: "Collect the",
    em: "order.",
    prompt: "Ask the seller for this order's 4-digit pickup PIN and enter it here.",
    label: "Pickup PIN",
    placeholder: "0000",
    button: "Confirm pickup",
    footnote: "The seller gives you this PIN with the parcel. It shows you've got the right one.",
  },
  ready: {
    step: "delivery",
    length: 6,
    lead: "Confirm",
    em: "delivery.",
    prompt:
      "Hand the order to the buyer, then ask them for their 6-digit delivery code and enter it here.",
    label: "Delivery code",
    placeholder: "000 000",
    button: "Confirm delivery",
    footnote: "Only the buyer has this code. It's how Oakmonte knows the order reached them.",
  },
} as const;

type View = {
  state: State;
  storeName: string | null;
  itemCount: number;
  firstItem: string | null;
  triesLeft: number;
};

const MESSAGES: Record<Exclude<State, "ready" | "collect">, { title: string; note: string }> = {
  done: {
    title: "Delivered",
    note: "This order is confirmed. Thank you!",
  },
  not_sent: {
    title: "Not collected yet",
    note: "This order is still waiting to be collected from the seller. Enter the code once it's in the buyer's hands.",
  },
  closed: {
    title: "Don't deliver this order",
    note: "It was cancelled or refunded. Take it back to the seller.",
  },
  disputed: {
    title: "Problem reported",
    note: "The buyer reported a problem with this order. Oakmonte is sorting it out with the seller; there's nothing to enter here.",
  },
  collect_locked: {
    title: "Too many wrong PINs",
    note: "This link has stopped taking pickup PINs. The buyer can still confirm delivery from their own order page.",
  },
  locked: {
    title: "Too many wrong codes",
    note: "This link has stopped taking codes. The buyer can confirm delivery from their own order page instead.",
  },
};

function RiderPage() {
  const { key } = Route.useParams();
  // undefined = loading, null = no such link.
  const [view, setView] = useState<View | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collected, setCollected] = useState(false);

  async function load() {
    setFailed(false);
    try {
      const res = await fetch(`/api/delivery/${encodeURIComponent(key)}`);
      if (res.status === 404) return setView(null);
      if (!res.ok) throw new Error(String(res.status));
      setView((await res.json()) as View);
    } catch {
      setFailed(true);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const digits = code.replace(/\D/g, "");
  const step =
    view && (view.state === "collect" || view.state === "ready") ? STEPS[view.state] : null;
  const message =
    view && view.state !== "collect" && view.state !== "ready" ? MESSAGES[view.state] : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!step || digits.length !== step.length || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/delivery/${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: step.step, code: digits }),
      });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        state?: string;
        triesLeft?: number | null;
      } | null;
      if (res.ok && body?.ok) {
        setCode("");
        if (step.step === "pickup") {
          // On to the delivery step.
          setCollected(true);
          await load();
        } else {
          setView((v) => (v ? { ...v, state: "done" } : v));
        }
        return;
      }
      if (body?.state === "wrong") {
        const left = body.triesLeft ?? 0;
        const what = step.step === "pickup" ? "PIN" : "code";
        setError(`That ${what} isn't right. ${left === 1 ? "1 try" : `${left} tries`} left.`);
        setCode("");
        return;
      }
      if (body?.state === "busy") {
        setError("Couldn't check that code. Try again.");
        return;
      }
      // Anything else changed the link's state (locked, closed...): show it.
      await load();
    } catch {
      setError("Couldn't reach Oakmonte. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  const parcel =
    view && view.firstItem
      ? view.itemCount > 1
        ? `${view.firstItem} and ${view.itemCount - 1} more`
        : view.firstItem
      : null;

  return (
    <main className="oak-rider">
      <style>{CSS}</style>
      <div className="oak-rider-grid" aria-hidden />

      <div className="oak-rider-inner">
        <header className="oak-rider-mark">
          <img src={logoO} alt="Oakmonte" />
          <span className="oak-rider-word">akmonte</span>
        </header>

        <h1 className="oak-rider-title">
          {step ? (
            <>
              {step.lead} <em>{step.em}</em>
            </>
          ) : (
            <>
              Confirm <em>delivery.</em>
            </>
          )}
        </h1>

        {view === undefined && !failed && <div className="oak-rider-card oak-rider-skeleton" />}
        {view === undefined && failed && (
          <div className="flex flex-col items-start gap-3">
            <p className="oak-rider-muted">Couldn&apos;t load this delivery.</p>
            <button type="button" onClick={() => void load()} className="oak-rider-pill-ghost">
              Try again
            </button>
          </div>
        )}
        {view === null && (
          <p className="oak-rider-muted">
            This delivery link isn&apos;t valid. Check you opened the whole link.
          </p>
        )}

        {view && (
          <>
            <section className="oak-rider-card">
              <p className="oak-rider-label">Order from {view.storeName ?? "an Oakmonte store"}</p>
              {parcel && <p className="oak-rider-parcel">{parcel}</p>}
            </section>

            {collected && view.state === "ready" && (
              <p role="status" className="oak-rider-note">
                Pickup confirmed. Keep this page: you&apos;ll need it at the buyer&apos;s door.
              </p>
            )}

            {step ? (
              <form key={step.step} onSubmit={(e) => void submit(e)} className="oak-rider-form">
                <p className="oak-rider-prompt">{step.prompt}</p>
                <input
                  value={code}
                  onChange={(e) =>
                    setCode(
                      e.target.value.replace(/[^\d ]/g, "").slice(0, step.length === 6 ? 7 : 4),
                    )
                  }
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label={step.label}
                  placeholder={step.placeholder}
                  className="oak-rider-code"
                />
                {error && <p className="oak-rider-error">{error}</p>}
                <button
                  type="submit"
                  disabled={digits.length !== step.length || sending}
                  className="oak-rider-pill"
                >
                  {sending ? "Checking…" : step.button}
                </button>
                <p className="oak-rider-foot">{step.footnote}</p>
              </form>
            ) : (
              message && (
                <section className="oak-rider-result">
                  {view.state === "done" && (
                    <span className="oak-rider-tick">
                      <CheckCircle2 size={30} />
                    </span>
                  )}
                  <p className="oak-rider-result-title">{message.title}</p>
                  <p className="oak-rider-muted">{message.note}</p>
                </section>
              )
            )}
          </>
        )}
      </div>
    </main>
  );
}

/* Dressed like the landing page (routes/index.tsx's .oak-sellers): white with
 * the same soft blue gradient, grid, Manrope, DM Mono labels,
 * a Georgia italic word in the headline, and the blue pill button. Scoped
 * here rather than shared, as the landing keeps its CSS to itself. */
const CSS = `
.oak-rider{--blue:#2151F5;--primary:#1455d9;--ink:#111827;--muted:#475467;--faint:#98a2b3;--line:#d8dee8;
  position:relative;min-height:100dvh;overflow:hidden;color:var(--ink);font-family:'Manrope',sans-serif;
  background:linear-gradient(120deg,#fff 0%,#f4f7fb 52%,#eaf1ff 100%);
  padding:calc(env(safe-area-inset-top) + 22px) 22px calc(env(safe-area-inset-bottom) + 40px)}
.oak-rider-grid{position:absolute;inset:0;opacity:.5;pointer-events:none;
  background-image:linear-gradient(rgba(20,85,217,.08) 1px,transparent 1px),linear-gradient(90deg,rgba(20,85,217,.08) 1px,transparent 1px);
  background-size:88px 88px;mask-image:linear-gradient(160deg,black,transparent 70%)}
.oak-rider-inner{position:relative;z-index:1;margin:0 auto;max-width:440px;display:flex;flex-direction:column}
.oak-rider-mark{display:flex;align-items:baseline}
.oak-rider-mark img{height:34px;width:auto;transform:translateY(3px)}
.oak-rider-word{font-family:'Inter',ui-sans-serif,system-ui,sans-serif;font-size:21px;letter-spacing:-.01em;line-height:1}
.oak-rider-title{margin:48px 0 26px;font-size:clamp(46px,14vw,72px);line-height:.9;letter-spacing:-.07em;word-spacing:.1em;font-weight:600}
.oak-rider-title em{font-family:Georgia,serif;font-weight:400;color:var(--blue)}
.oak-rider-card{border:1px solid var(--line);border-radius:22px;background:rgba(255,255,255,.82);backdrop-filter:blur(12px);padding:16px 18px}
.oak-rider-skeleton{height:180px;animation:oakRiderPulse 1.4s ease-in-out infinite}
@keyframes oakRiderPulse{50%{opacity:.55}}
.oak-rider-label{font:11px 'DM Mono',monospace;letter-spacing:.04em;color:var(--muted)}
.oak-rider-parcel{margin-top:6px;font-size:17px;font-weight:700;letter-spacing:-.01em}
.oak-rider-note{margin-top:12px;border-radius:16px;background:#eaf1ff;color:#1e3a8a;padding:12px 16px;font-size:14px;line-height:1.5}
.oak-rider-form{margin-top:22px;display:flex;flex-direction:column;gap:12px}
.oak-rider-prompt{font-size:15px;line-height:1.55;color:var(--muted)}
.oak-rider-code{height:68px;width:100%;border:1px solid var(--line);border-radius:20px;background:#fff;text-align:center;
  font:600 30px 'Manrope',sans-serif;letter-spacing:.3em;font-variant-numeric:tabular-nums;color:var(--ink);outline:none;
  transition:border-color .25s cubic-bezier(.22,1,.36,1),box-shadow .25s cubic-bezier(.22,1,.36,1)}
.oak-rider-code::placeholder{color:#c5ccd8}
.oak-rider-code:focus{border-color:var(--blue);box-shadow:0 0 0 4px rgba(33,81,245,.12)}
.oak-rider-error{font-size:14px;color:#b42318}
.oak-rider-pill{height:54px;border-radius:999px;background:var(--blue);color:#fff;font-size:15px;font-weight:800;border:0;
  transition:transform .15s cubic-bezier(.22,1,.36,1),opacity .25s}
.oak-rider-pill:active{transform:scale(.97)}
.oak-rider-pill:disabled{opacity:.35}
.oak-rider-pill-ghost{height:44px;padding:0 22px;border-radius:999px;border:1px solid var(--line);background:#fff;font-size:14px;font-weight:700}
.oak-rider-foot{font-size:13px;line-height:1.55;color:var(--faint)}
.oak-rider-muted{font-size:15px;line-height:1.55;color:var(--muted)}
.oak-rider-result{margin-top:26px;display:flex;flex-direction:column;align-items:flex-start;gap:8px}
.oak-rider-tick{display:grid;place-items:center;width:56px;height:56px;border-radius:50%;background:var(--blue);color:#fff;box-shadow:0 0 0 8px rgba(33,81,245,.1)}
.oak-rider-result-title{margin-top:6px;font-size:24px;font-weight:700;letter-spacing:-.02em}
@media (prefers-reduced-motion:reduce){.oak-rider-skeleton{animation:none}}
`;

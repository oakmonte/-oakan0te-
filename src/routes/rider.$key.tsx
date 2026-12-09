import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2 } from "lucide-react";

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
    heading: "Collect the order",
    prompt: "Ask the seller for this order's 4-digit pickup PIN and enter it here.",
    label: "Pickup PIN",
    placeholder: "0000",
    button: "Confirm pickup",
    footnote: "The seller gives you this PIN with the parcel. It shows you've got the right one.",
  },
  ready: {
    step: "delivery",
    length: 6,
    heading: "Confirm delivery",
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
    <div className="min-h-dvh bg-chat-bg px-5 pb-[calc(env(safe-area-inset-bottom)+2rem)] pt-[calc(env(safe-area-inset-top)+1.5rem)] text-chat-text">
      <div className="mx-auto flex w-full max-w-[420px] flex-col gap-4">
        <p className="text-[13px] font-semibold tracking-[0.08em] text-chat-muted">OAKMONTE</p>
        <h1 className="text-[26px] font-bold leading-tight tracking-[-0.02em]">
          {step?.heading ?? "Confirm delivery"}
        </h1>

        {view === undefined && !failed && (
          <div className="h-48 animate-pulse rounded-[20px] border border-chat-border bg-chat-elevated" />
        )}
        {view === undefined && failed && (
          <div className="flex flex-col items-start gap-3">
            <p className="text-[15px] text-chat-muted">Couldn&apos;t load this delivery.</p>
            <button
              type="button"
              onClick={() => void load()}
              className="h-11 rounded-full bg-chat-soft px-6 text-[14px] font-semibold active:scale-[0.98]"
            >
              Try again
            </button>
          </div>
        )}
        {view === null && (
          <p className="text-[15px] leading-relaxed text-chat-muted">
            This delivery link isn&apos;t valid. Check you opened the whole link.
          </p>
        )}

        {view && (
          <>
            <section className="rounded-[20px] border border-chat-border bg-chat-elevated p-4">
              <p className="text-[13px] text-chat-muted">
                Order from {view.storeName ?? "an Oakmonte store"}
              </p>
              {parcel && <p className="mt-1 text-[16px] font-semibold">{parcel}</p>}
            </section>

            {collected && view.state === "ready" && (
              <p
                role="status"
                className="rounded-2xl bg-chat-soft px-4 py-3 text-[14px] leading-relaxed"
              >
                Pickup confirmed. Keep this page: you&apos;ll need it at the buyer&apos;s door.
              </p>
            )}

            {step ? (
              <form
                key={step.step}
                onSubmit={(e) => void submit(e)}
                className="flex flex-col gap-3"
              >
                <p className="text-[15px] leading-relaxed">{step.prompt}</p>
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
                  className="h-16 w-full rounded-2xl border border-chat-border bg-chat-elevated text-center text-[30px] font-semibold tracking-[0.3em] tabular-nums outline-none placeholder:text-chat-faint focus:border-chat-text"
                />
                {error && <p className="text-[14px] text-chat-muted">{error}</p>}
                <button
                  type="submit"
                  disabled={digits.length !== step.length || sending}
                  className="flex h-12 items-center justify-center rounded-full bg-chat-text text-[16px] font-semibold text-chat-inverse active:scale-[0.98] disabled:opacity-40"
                >
                  {sending ? "Checking…" : step.button}
                </button>
                <p className="text-[13px] leading-relaxed text-chat-muted">{step.footnote}</p>
              </form>
            ) : (
              message && (
                <section className="flex flex-col items-start gap-2">
                  {view.state === "done" && <CheckCircle2 size={36} className="text-chat-text" />}
                  <p className="text-[20px] font-bold">{message.title}</p>
                  <p className="text-[15px] leading-relaxed text-chat-muted">{message.note}</p>
                </section>
              )
            )}
          </>
        )}
      </div>
    </div>
  );
}

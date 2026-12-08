import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2 } from "lucide-react";

// The rider link (delivery-code.ts): whoever hands the order over -- the
// courier's rider, or the seller -- opens it at the door and types the code the
// buyer reads out. The right code marks the order delivered and pays the
// seller. No sign-in, no buyer details: the page shows only enough (the store,
// what's in the parcel) to know it's the right link.
export const Route = createFileRoute("/d/$key")({
  head: () => ({
    meta: [
      { title: "Confirm delivery — Oakmonte" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: RiderPage,
});

type State = "ready" | "done" | "not_sent" | "closed" | "disputed" | "locked";

type View = {
  state: State;
  storeName: string | null;
  itemCount: number;
  firstItem: string | null;
  triesLeft: number;
};

const MESSAGES: Record<Exclude<State, "ready">, { title: string; note: string }> = {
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

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (digits.length !== 6 || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/delivery/${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: digits }),
      });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        state?: string;
        triesLeft?: number | null;
      } | null;
      if (res.ok && body?.ok) {
        setView((v) => (v ? { ...v, state: "done" } : v));
        return;
      }
      if (body?.state === "wrong") {
        const left = body.triesLeft ?? 0;
        setError(`That code isn't right. ${left === 1 ? "1 try" : `${left} tries`} left.`);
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
        <h1 className="text-[26px] font-bold leading-tight tracking-[-0.02em]">Confirm delivery</h1>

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

            {view.state === "ready" ? (
              <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
                <p className="text-[15px] leading-relaxed">
                  Hand the order to the buyer, then ask them for their{" "}
                  <strong>6-digit delivery code</strong> and enter it here.
                </p>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, "").slice(0, 7))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label="Delivery code"
                  placeholder="000 000"
                  className="h-16 w-full rounded-2xl border border-chat-border bg-chat-elevated text-center text-[30px] font-semibold tracking-[0.3em] tabular-nums outline-none placeholder:text-chat-faint focus:border-chat-text"
                />
                {error && <p className="text-[14px] text-chat-muted">{error}</p>}
                <button
                  type="submit"
                  disabled={digits.length !== 6 || sending}
                  className="flex h-12 items-center justify-center rounded-full bg-chat-text text-[16px] font-semibold text-chat-inverse active:scale-[0.98] disabled:opacity-40"
                >
                  {sending ? "Checking…" : "Confirm delivery"}
                </button>
                <p className="text-[13px] leading-relaxed text-chat-muted">
                  Only the buyer has this code. It&apos;s how Oakmonte knows the order reached them.
                </p>
              </form>
            ) : (
              <section className="flex flex-col items-start gap-2">
                {view.state === "done" && <CheckCircle2 size={36} className="text-chat-text" />}
                <p className="text-[20px] font-bold">{MESSAGES[view.state].title}</p>
                <p className="text-[15px] leading-relaxed text-chat-muted">
                  {MESSAGES[view.state].note}
                </p>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

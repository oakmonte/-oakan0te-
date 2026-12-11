import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Card, ErrorNote } from "@/components/staff/staff-ui";
import { staffApi, when } from "@/lib/staff-api";
import { KIND_LABEL, type SignalsResponse, type StoreSignals } from "@/lib/staff-signals";

// Where buyers are being pulled off Oakmonte: per store, how often its chats
// tried to move a sale elsewhere, and how many of those chats still ended in
// an order here. Counts only -- nobody's messages are read to make this page.
export const Route = createFileRoute("/staff/signals")({
  component: StaffSignals,
});

const RANGES = [7, 28, 90] as const;

function StaffSignals() {
  const [days, setDays] = useState<number>(28);
  const [data, setData] = useState<(SignalsResponse & { notReady?: boolean }) | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    staffApi<SignalsResponse & { notReady?: boolean }>(`/api/staff/signals?days=${days}`)
      .then((d) => !cancelled && setData(d))
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [days]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">Off-platform signals</h1>
        <div className="ml-auto flex gap-1 rounded-lg border border-neutral-200 bg-white p-1">
          {RANGES.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`rounded-md px-3 py-1 text-sm ${
                days === d ? "bg-neutral-900 text-white" : "text-neutral-600"
              }`}
            >
              {d} days
            </button>
          ))}
        </div>
      </div>

      <p className="text-sm text-neutral-600">
        Chats that tried to take a sale off Oakmonte. <b>Blocked</b> means a phone number, email,
        link or handle the chat refused. <b>Sent</b> means a message that got through but steered
        the buyer away, for example &ldquo;pay me directly&rdquo; or &ldquo;check my bio&rdquo;.{" "}
        <b>Still ordered</b> counts flagged chats where the buyer ordered here afterwards. No
        message text is shown or stored.
      </p>

      <ErrorNote>{error}</ErrorNote>

      {data?.notReady ? (
        <Card>
          <p className="text-sm text-neutral-600">
            Not switched on yet: the <code>message_flags</code> table needs its migration applied.
          </p>
        </Card>
      ) : !data ? (
        <div className="h-24 animate-pulse rounded-xl bg-neutral-100" aria-busy="true" />
      ) : data.stores.length === 0 ? (
        <Card>
          <p className="text-sm text-neutral-600">No signals in the last {data.days} days.</p>
        </Card>
      ) : (
        <>
          <p className="text-xs text-neutral-500">
            {data.total} flagged message{data.total === 1 ? "" : "s"} since {when(data.since)}
          </p>
          <div className="flex flex-col gap-3">
            {data.stores.map((s) => (
              <StoreCard key={s.storeId ?? "none"} s={s} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function StoreCard({ s }: { s: StoreSignals }) {
  const quiet = s.chats - s.ordered;
  return (
    <Card
      title={
        <span className="flex flex-wrap items-baseline gap-x-2">
          {s.storeName}
          {s.storeUsername ? (
            <span className="text-xs font-normal text-neutral-500">@{s.storeUsername}</span>
          ) : null}
          <span className="ml-auto text-xs font-normal text-neutral-500">
            last {when(s.lastAt)}
          </span>
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Flagged" value={s.flags} />
        <Stat label="Blocked / sent" value={`${s.blocked} / ${s.sent}`} />
        <Stat label="By seller / buyer" value={`${s.bySeller} / ${s.byBuyer}`} />
        <Stat
          label="Still ordered"
          value={`${s.ordered} of ${s.chats} chat${s.chats === 1 ? "" : "s"}`}
          note={quiet > 0 ? `${quiet} went quiet` : undefined}
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {Object.entries(s.kinds)
          .sort((a, b) => b[1] - a[1])
          .map(([kind, n]) => (
            <span
              key={kind}
              className="rounded-full bg-neutral-100 px-2.5 py-1 text-xs text-neutral-700"
            >
              {KIND_LABEL[kind] ?? kind} · {n}
            </span>
          ))}
      </div>
    </Card>
  );
}

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <div>
      <div className="text-xs text-neutral-500">{label}</div>
      <div className="text-base font-semibold tabular-nums text-neutral-900">{value}</div>
      {note ? <div className="text-xs text-neutral-500">{note}</div> : null}
    </div>
  );
}

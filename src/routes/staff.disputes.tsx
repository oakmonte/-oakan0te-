import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  Card,
  ErrorNote,
  Field,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "@/components/staff/staff-ui";
import { staffApi, when } from "@/lib/staff-api";
import { nairaFromKobo } from "@/lib/order-format";
import { orderRef } from "@/lib/order-status";

// Buyers' problem reports still waiting on Oakmonte, and seller payouts still
// owed. Release / Refund / Retry each ask once more, with the amount, before
// anything moves; the server decides again whether it may (disputes.server.ts).
export const Route = createFileRoute("/staff/disputes")({
  component: StaffDisputes,
});

type Dispute = {
  orderId: string;
  store: { id: string | null; name: string | null; handle: string | null };
  buyer: { name: string | null; email: string | null; guest: boolean };
  status: string;
  itemsKobo: number;
  deliveryKobo: number;
  totalKobo: number;
  sellerShareKobo: number;
  paymentStatus: string | null;
  deliveryMethod: string;
  courierName: string | null;
  trackingUrl: string | null;
  deliveredAt: string | null;
  reportedAt: string;
  report: string | null;
  hold: {
    held: boolean;
    reportUntil: string | null;
    dispute: { note: string | null; at: string } | null;
  };
  payout: { status: string; amountKobo: number; note: string | null } | null;
  actions: { release: boolean; refund: boolean; blocked: string | null };
};

type Owed = {
  id: string;
  orderId: string;
  orderStatus: string | null;
  store: { id: string | null; name: string | null; handle: string | null };
  amountKobo: number;
  note: string | null;
  createdAt: string;
};

/** A paid order the seller hasn't sent (unsent-orders.ts). */
type Stuck = {
  orderId: string;
  store: { id: string | null; name: string | null; handle: string | null };
  buyer: { name: string | null; email: string | null; guest: boolean };
  totalKobo: number;
  deliveryMethod: string;
  since: string;
  days: number;
  requestedAt: string | null;
  requestNote: string | null;
};

type Data = { disputes: Dispute[]; payouts: Owed[]; stuck: Stuck[]; canAct: boolean };

const bigButton = `${buttonClass} min-h-12 w-full text-base sm:w-auto`;
const bigSecondary = `${secondaryButtonClass} min-h-12 w-full text-base sm:w-auto`;

function StaffDisputes() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    staffApi<Data>("/api/staff/disputes")
      .then(setData)
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  const finished = (message: string) => {
    setDone(message);
    load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Disputes & payouts</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Buyers who reported a problem after delivery, paid orders sellers haven&apos;t sent, and
          sellers we still owe.
        </p>
      </div>

      {done ? (
        <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
          {done}
        </p>
      ) : null}
      <ErrorNote>{error}</ErrorNote>
      {!data && !error ? <p className="text-sm text-neutral-500">Loading…</p> : null}

      {data ? (
        <>
          <section className="space-y-3">
            <h2 className="text-base font-semibold">Open disputes ({data.disputes.length})</h2>
            {!data.canAct ? (
              <p className="text-sm text-neutral-600">
                You can read these. Only an admin can release or refund.
              </p>
            ) : null}
            {data.disputes.length === 0 ? (
              <p className="text-sm text-neutral-500">No open disputes.</p>
            ) : (
              data.disputes.map((d) => (
                <DisputeCard key={d.orderId} d={d} canAct={data.canAct} onDone={finished} />
              ))
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold">Waiting to be sent ({data.stuck.length})</h2>
            <p className="text-sm text-neutral-600">
              Paid orders the seller hasn&apos;t sent in 5 days, or whose buyer asked for their
              money back (they can from day 7). The seller was reminded on day 2 and day 4. Nothing
              here refunds by itself.
            </p>
            {data.stuck.length === 0 ? (
              <p className="text-sm text-neutral-500">Nothing waiting.</p>
            ) : (
              data.stuck.map((s) => (
                <StuckCard key={s.orderId} s={s} canAct={data.canAct} onDone={finished} />
              ))
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold">Payouts owed ({data.payouts.length})</h2>
            <p className="text-sm text-neutral-600">
              Seller payouts that failed, never started, or are still on their way. Retry checks
              with Paystack first, so it never pays twice.
            </p>
            {data.payouts.length === 0 ? (
              <p className="text-sm text-neutral-500">Nothing owed.</p>
            ) : (
              data.payouts.map((p) => (
                <OwedCard key={p.id} p={p} canAct={data.canAct} onDone={finished} />
              ))
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

const METHOD: Record<string, string> = {
  courier: "Courier",
  flat: "Seller delivered it",
  pickup: "Pickup",
};

function holdText(d: Dispute): string {
  if (d.payout) {
    return d.payout.status === "paid" ? "Seller already paid" : "Seller's payout has started";
  }
  if (d.hold.held) return "Held: the seller hasn't been paid";
  if (d.status === "shipped") return "Held: on its way, the seller hasn't been paid";
  return "Not held";
}

function DisputeCard({
  d,
  canAct,
  onDone,
}: {
  d: Dispute;
  canAct: boolean;
  onDone: (message: string) => void;
}) {
  const [confirm, setConfirm] = useState<"release" | "refund" | null>(null);
  const store = d.store.name ?? "Store (deleted)";
  const buyer = d.buyer.name ?? d.buyer.email ?? "The buyer";

  return (
    <Card
      title={
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span>{store}</span>
          <span className="font-mono text-xs text-neutral-500">{orderRef(d.orderId)}</span>
        </span>
      }
    >
      <blockquote className="mb-3 whitespace-pre-wrap rounded-lg bg-amber-50 px-3 py-2 text-[15px] leading-relaxed text-amber-950">
        {d.report || "No details given."}
      </blockquote>
      <dl>
        <Field label="Reported">{when(d.reportedAt)}</Field>
        <Field label="Buyer">
          {buyer}
          {d.buyer.guest ? " (guest)" : ""}
          {d.buyer.email && d.buyer.name ? ` · ${d.buyer.email}` : ""}
        </Field>
        <Field label="Buyer paid">
          {nairaFromKobo(d.totalKobo)} ({nairaFromKobo(d.itemsKobo)} items +{" "}
          {nairaFromKobo(d.deliveryKobo)} delivery){d.paymentStatus ? ` · ${d.paymentStatus}` : ""}
        </Field>
        <Field label="Seller's share">{nairaFromKobo(d.sellerShareKobo)}</Field>
        <Field label="Delivery">
          {METHOD[d.deliveryMethod] ?? d.deliveryMethod}
          {d.courierName ? ` · ${d.courierName}` : ""}
          {" · "}
          {d.status}
          {d.deliveredAt ? ` ${when(d.deliveredAt)}` : ""}
          {d.trackingUrl ? (
            <>
              {" · "}
              <a href={d.trackingUrl} target="_blank" rel="noreferrer" className="underline">
                Tracking
              </a>
            </>
          ) : null}
        </Field>
        <Field label="Payout">{holdText(d)}</Field>
        <Field label="Order id">{d.orderId}</Field>
      </dl>

      <div className="mt-3 space-y-3">
        {d.actions.blocked ? (
          <p className="text-sm text-neutral-600">{d.actions.blocked}</p>
        ) : !canAct ? null : confirm === "release" ? (
          <Confirm
            path={`/api/staff/disputes/${d.orderId}`}
            body={{ action: "release" }}
            confirmLabel={`Yes, pay ${nairaFromKobo(d.sellerShareKobo)}`}
            onCancel={() => setConfirm(null)}
            onDone={() => onDone(`Released ${orderRef(d.orderId)} to ${store}.`)}
          >
            Pay <strong>{store}</strong> <strong>{nairaFromKobo(d.sellerShareKobo)}</strong>? The
            buyer's report is closed and the money goes to the seller's bank.{" "}
            <strong>This can't be undone.</strong>
          </Confirm>
        ) : confirm === "refund" ? (
          <Confirm
            path={`/api/staff/disputes/${d.orderId}`}
            body={{ action: "refund" }}
            confirmLabel={`Yes, refund ${nairaFromKobo(d.totalKobo)}`}
            onCancel={() => setConfirm(null)}
            onDone={(r) => onDone(refundMessage(d, r))}
          >
            Refund <strong>{buyer}</strong> <strong>{nairaFromKobo(d.totalKobo)}</strong>? The order
            is cancelled and everything they paid goes back, delivery included (and any extra
            delivery fee they paid on top). {store} is not paid for this order.{" "}
            <strong>This can't be undone.</strong>
          </Confirm>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" className={bigButton} onClick={() => setConfirm("release")}>
              Release to seller
            </button>
            <button type="button" className={bigSecondary} onClick={() => setConfirm("refund")}>
              Refund buyer
            </button>
          </div>
        )}
      </div>
    </Card>
  );
}

function refundMessage(d: Dispute, result: Record<string, unknown>): string {
  const refund = result.refund as { outcome?: string; note?: string } | undefined;
  const ref = orderRef(d.orderId);
  if (refund?.outcome === "refunded") {
    return `Refund started for ${ref}: Paystack is returning ${nairaFromKobo(d.totalKobo)}.`;
  }
  if (refund?.outcome === "manual") {
    return `${ref} is cancelled, but the refund must be sent by hand: ${refund.note ?? "Paystack couldn't do it"}.`;
  }
  return `${ref} is cancelled. There was no confirmed payment to refund.`;
}

function StuckCard({
  s,
  canAct,
  onDone,
}: {
  s: Stuck;
  canAct: boolean;
  onDone: (message: string) => void;
}) {
  const [confirm, setConfirm] = useState<"refund" | "extend" | null>(null);
  const store = s.store.name ?? "Store (deleted)";
  const buyer = s.buyer.name ?? s.buyer.email ?? "The buyer";
  const ref = orderRef(s.orderId);
  return (
    <Card
      title={
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span>
            {store} · {s.days} days
          </span>
          <span className="font-mono text-xs text-neutral-500">{ref}</span>
        </span>
      }
    >
      {s.requestedAt ? (
        <blockquote className="mb-3 whitespace-pre-wrap rounded-lg bg-amber-50 px-3 py-2 text-[15px] leading-relaxed text-amber-950">
          The buyer asked for a refund {when(s.requestedAt)}.
          {s.requestNote
            ? `

${s.requestNote}`
            : ""}
        </blockquote>
      ) : null}
      <dl>
        <Field label="Waiting since">{when(s.since)}</Field>
        <Field label="Buyer">
          {buyer}
          {s.buyer.guest ? " (guest)" : ""}
          {s.buyer.email && s.buyer.name ? ` · ${s.buyer.email}` : ""}
        </Field>
        <Field label="Buyer paid">{nairaFromKobo(s.totalKobo)}</Field>
        <Field label="Delivery">{METHOD[s.deliveryMethod] ?? s.deliveryMethod}</Field>
        <Field label="Order id">{s.orderId}</Field>
      </dl>
      {!canAct ? null : (
        <div className="mt-3 space-y-3">
          {confirm === "refund" ? (
            <Confirm
              path={`/api/staff/unsent/${s.orderId}`}
              body={{ action: "refund" }}
              confirmLabel={`Yes, refund ${nairaFromKobo(s.totalKobo)}`}
              onCancel={() => setConfirm(null)}
              onDone={(r) => onDone(unsentRefundMessage(s, r))}
            >
              Refund <strong>{buyer}</strong> <strong>{nairaFromKobo(s.totalKobo)}</strong>? The
              order is declined for {store}, the items go back in stock, and everything the buyer
              paid goes back. <strong>This can&apos;t be undone.</strong>
            </Confirm>
          ) : confirm === "extend" ? (
            <Confirm
              path={`/api/staff/unsent/${s.orderId}`}
              body={{ action: "extend" }}
              confirmLabel="Yes, give more time"
              onCancel={() => setConfirm(null)}
              onDone={() => onDone(`${ref}: ${store} has more time. The clock starts again now.`)}
            >
              Give <strong>{store}</strong> more time? The order leaves this list and the waiting
              clock starts again: the seller is reminded on day 2 and 4, it comes back here on day
              5, and the buyer can ask again on day 7.
            </Confirm>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" className={bigButton} onClick={() => setConfirm("refund")}>
                Refund buyer
              </button>
              <button type="button" className={bigSecondary} onClick={() => setConfirm("extend")}>
                Give seller more time
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function unsentRefundMessage(s: Stuck, result: Record<string, unknown>): string {
  const refund = result.refund as { outcome?: string; note?: string } | undefined;
  const ref = orderRef(s.orderId);
  if (refund?.outcome === "refunded") {
    return `Refund started for ${ref}: Paystack is returning ${nairaFromKobo(s.totalKobo)}.`;
  }
  if (refund?.outcome === "manual") {
    return `${ref} is declined, but the refund must be sent by hand: ${refund.note ?? "Paystack couldn't do it"}.`;
  }
  return `${ref} is declined. There was no confirmed payment to refund.`;
}

function OwedCard({
  p,
  canAct,
  onDone,
}: {
  p: Owed;
  canAct: boolean;
  onDone: (message: string) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const store = p.store.name ?? "Store (deleted)";
  return (
    <Card
      title={
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span>
            {store} · {nairaFromKobo(p.amountKobo)}
          </span>
          <span className="font-mono text-xs text-neutral-500">{orderRef(p.orderId)}</span>
        </span>
      }
    >
      <dl>
        <Field label="What happened">{p.note ?? "No note"}</Field>
        <Field label="Owed since">{when(p.createdAt)}</Field>
        <Field label="Order">{p.orderStatus ?? "—"}</Field>
      </dl>
      {canAct ? (
        <div className="mt-3">
          {confirm ? (
            <Confirm
              path={`/api/staff/payouts/${p.id}/retry`}
              confirmLabel={`Yes, send ${nairaFromKobo(p.amountKobo)}`}
              onCancel={() => setConfirm(false)}
              onDone={(r) =>
                onDone(
                  r.outcome === "already_paid"
                    ? `${store} had already been paid. Marked paid.`
                    : `Retried ${store}'s payout: ${String(r.note ?? "sent")}.`,
                )
              }
            >
              Send <strong>{nairaFromKobo(p.amountKobo)}</strong> to <strong>{store}</strong>'s
              bank? We check with Paystack first that no earlier transfer went through.{" "}
              <strong>This can't be undone.</strong>
            </Confirm>
          ) : (
            <button type="button" className={bigButton} onClick={() => setConfirm(true)}>
              Retry payout
            </button>
          )}
        </div>
      ) : null}
    </Card>
  );
}

/** The last step before money moves: says what will happen, takes an
 *  optional note for the audit trail, and posts once. */
function Confirm({
  path,
  body,
  confirmLabel,
  onCancel,
  onDone,
  children,
}: {
  path: string;
  body?: Record<string, unknown>;
  confirmLabel: string;
  onCancel: () => void;
  onDone: (result: Record<string, unknown>) => void;
  children: ReactNode;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await staffApi<Record<string, unknown>>(path, {
        method: "POST",
        body: { ...body, note: note.trim() || undefined },
      });
      onDone(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-neutral-300 bg-neutral-50 p-3">
      <p className="text-[15px] leading-relaxed text-neutral-900">{children}</p>
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={500}
        placeholder="Note for the record (optional)"
        aria-label="Note for the record"
        className={inputClass}
      />
      <ErrorNote>{error}</ErrorNote>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" className={bigButton} disabled={busy} onClick={go}>
          {busy ? "Working…" : confirmLabel}
        </button>
        <button type="button" className={bigSecondary} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

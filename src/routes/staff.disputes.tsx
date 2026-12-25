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

// Every order whose money is waiting on a person (api.staff.disputes.ts lists
// what each section is). Anything that moves money asks once more, with the
// amount; the server decides again whether it may (disputes.server.ts).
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
  actions: { release: boolean; refund: boolean; close: boolean; blocked: string | null };
};

type StoreRef = { id: string | null; name: string | null; handle: string | null };

/** Sent over a week ago, and nobody can say it arrived. */
type Unconfirmed = {
  orderId: string;
  store: StoreRef;
  buyer: { name: string | null; email: string | null; phone: string | null };
  totalKobo: number;
  sellerShareKobo: number;
  sellerCarries: boolean;
  courierName: string | null;
  trackingUrl: string | null;
  sentAt: string;
  collectedAt: string | null;
};

/** A buyer whose money hasn't gone back yet. */
type OwedRefund = {
  paymentId: string;
  orderId: string;
  orderStatus: string;
  amountKobo: number;
  reference: string | null;
  canRetry: boolean;
  why: string;
  buyer: { name: string | null; email: string | null };
};

/** Delivered, and the seller's payout never got written down. */
type Unpaid = {
  orderId: string;
  store: StoreRef;
  sellerShareKobo: number;
  deliveredAt: string;
  decided: boolean;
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

type Data = {
  disputes: Dispute[];
  unconfirmed: Unconfirmed[];
  refunds: OwedRefund[];
  unpaid: Unpaid[];
  payouts: Owed[];
  stuck: Stuck[];
  canAct: boolean;
};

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
        <h1 className="text-2xl font-semibold tracking-tight">Disputes & payouts</h1>
        <p className="mt-1 text-sm text-stone-600">
          Every order whose money is waiting on us: problems, refunds that didn&apos;t go, orders
          nobody confirmed, and sellers we still owe.
        </p>
      </div>

      {done ? (
        <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
          {done}
        </p>
      ) : null}
      <ErrorNote>{error}</ErrorNote>
      {!data && !error ? <p className="text-sm text-stone-500">Loading…</p> : null}

      {data ? (
        <>
          <section className="space-y-3">
            <h2 className="text-base font-semibold">Open disputes ({data.disputes.length})</h2>
            {!data.canAct ? (
              <p className="text-sm text-stone-600">
                You can read these. Only an admin can release or refund.
              </p>
            ) : null}
            {data.disputes.length === 0 ? (
              <p className="text-sm text-stone-500">No open disputes.</p>
            ) : (
              data.disputes.map((d) => (
                <DisputeCard key={d.orderId} d={d} canAct={data.canAct} onDone={finished} />
              ))
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold">Refunds to send ({data.refunds.length})</h2>
            <p className="text-sm text-stone-600">
              Buyers whose money hasn&apos;t gone back. Try Paystack again, or return it by hand and
              mark it as sent.
            </p>
            {data.refunds.length === 0 ? (
              <p className="text-sm text-stone-500">Nobody is waiting for a refund.</p>
            ) : (
              data.refunds.map((r) => (
                <RefundCard key={r.paymentId} r={r} canAct={data.canAct} onDone={finished} />
              ))
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold">
              Sent, never confirmed ({data.unconfirmed.length})
            </h2>
            <p className="text-sm text-stone-600">
              Sent at least 7 days ago with no delivery code, no word from the buyer and no pickup
              or delivery we can rely on. Ask the buyer before you pay the seller.
            </p>
            {data.unconfirmed.length === 0 ? (
              <p className="text-sm text-stone-500">Nothing to check.</p>
            ) : (
              data.unconfirmed.map((u) => (
                <UnconfirmedCard key={u.orderId} u={u} canAct={data.canAct} onDone={finished} />
              ))
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold">Delivered, not paid ({data.unpaid.length})</h2>
            <p className="text-sm text-stone-600">
              The payout didn&apos;t start. It&apos;s tried again every morning. If one stays here,
              tap Pay seller to see why.
            </p>
            {data.unpaid.length === 0 ? (
              <p className="text-sm text-stone-500">Nothing here.</p>
            ) : (
              data.unpaid.map((u) => (
                <UnpaidCard key={u.orderId} u={u} canAct={data.canAct} onDone={finished} />
              ))
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold">Waiting to be sent ({data.stuck.length})</h2>
            <p className="text-sm text-stone-600">
              Paid orders the seller hasn&apos;t sent in 5 days, or whose buyer asked for their
              money back (they can from day 7). The seller was reminded on day 2 and day 4. Nothing
              here refunds by itself.
            </p>
            {data.stuck.length === 0 ? (
              <p className="text-sm text-stone-500">Nothing waiting.</p>
            ) : (
              data.stuck.map((s) => (
                <StuckCard key={s.orderId} s={s} canAct={data.canAct} onDone={finished} />
              ))
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold">Payouts owed ({data.payouts.length})</h2>
            <p className="text-sm text-stone-600">
              Seller payouts that failed, never started, or are still on their way. Retry checks
              with Paystack first, so it never pays twice.
            </p>
            {data.payouts.length === 0 ? (
              <p className="text-sm text-stone-500">Nothing owed.</p>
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
  if (d.status === "paid") return "Held: the seller hasn't sent it";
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
  const [confirm, setConfirm] = useState<"release" | "refund" | "close" | null>(null);
  const store = d.store.name ?? "Store (deleted)";
  const buyer = d.buyer.name ?? d.buyer.email ?? "The buyer";

  return (
    <Card
      title={
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span>{store}</span>
          <span className="font-mono text-xs text-stone-500">{orderRef(d.orderId)}</span>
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
          <>
            <p className="text-sm text-stone-600">{d.actions.blocked}</p>
            {!canAct || !d.actions.close ? null : confirm === "close" ? (
              <Confirm
                path={`/api/staff/disputes/${d.orderId}`}
                body={{ action: "close" }}
                confirmLabel="Yes, close it"
                onCancel={() => setConfirm(null)}
                onDone={() => onDone(`Closed the report on ${orderRef(d.orderId)}.`)}
              >
                Close this report? No money moves. The order just leaves this list.
              </Confirm>
            ) : (
              <button type="button" className={bigSecondary} onClick={() => setConfirm("close")}>
                Close report
              </button>
            )}
          </>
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
            {d.status === "shipped"
              ? "It's still on its way, so agree with the seller how they get it back first. "
              : ""}
            <strong>This can't be undone.</strong>
          </Confirm>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row">
            {d.actions.release ? (
              <button type="button" className={bigButton} onClick={() => setConfirm("release")}>
                Release to seller
              </button>
            ) : null}
            {d.actions.refund ? (
              <button type="button" className={bigSecondary} onClick={() => setConfirm("refund")}>
                Refund buyer
              </button>
            ) : null}
          </div>
        )}
      </div>
    </Card>
  );
}

function refundMessage(
  d: { orderId: string; totalKobo: number },
  result: Record<string, unknown>,
): string {
  const refund = result.refund as { outcome?: string; note?: string } | undefined;
  const ref = orderRef(d.orderId);
  if (refund?.outcome === "refunded") {
    return `Refund started for ${ref}: Paystack is returning ${nairaFromKobo(d.totalKobo)}.`;
  }
  if (refund?.outcome === "manual") {
    return `${ref} is cancelled, but the refund didn't go: ${refund.note ?? "Paystack couldn't do it"}. It's under Refunds to send.`;
  }
  return `${ref} is cancelled. There was no confirmed payment to refund.`;
}

function CardTitle({ name, orderId }: { name: string; orderId: string }) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span>{name}</span>
      <span className="font-mono text-xs text-stone-500">{orderRef(orderId)}</span>
    </span>
  );
}

function RefundCard({
  r,
  canAct,
  onDone,
}: {
  r: OwedRefund;
  canAct: boolean;
  onDone: (message: string) => void;
}) {
  const [confirm, setConfirm] = useState<"retry" | "sent" | null>(null);
  const buyer = r.buyer.name ?? r.buyer.email ?? "The buyer";
  const amount = nairaFromKobo(r.amountKobo);
  const path = `/api/staff/refunds/${r.paymentId}`;
  return (
    <Card title={<CardTitle name={`${buyer} · ${amount}`} orderId={r.orderId} />}>
      <dl>
        <Field label="What happened">{r.why}</Field>
        <Field label="Buyer">
          {buyer}
          {r.buyer.email && r.buyer.name ? ` · ${r.buyer.email}` : ""}
        </Field>
        <Field label="Order">{r.orderStatus.replace(/_/g, " ")}</Field>
        <Field label="Paystack reference">{r.reference ?? "None"}</Field>
      </dl>
      {!canAct ? null : (
        <div className="mt-3">
          {confirm === "retry" ? (
            <Confirm
              path={path}
              body={{ action: "retry" }}
              confirmLabel={`Yes, refund ${amount}`}
              onCancel={() => setConfirm(null)}
              onDone={() => onDone(`Refund started for ${orderRef(r.orderId)}.`)}
            >
              Ask Paystack again to return <strong>{amount}</strong> to <strong>{buyer}</strong>? If
              it already went back, Paystack refuses. <strong>This can&apos;t be undone.</strong>
            </Confirm>
          ) : confirm === "sent" ? (
            <Confirm
              path={path}
              body={{ action: "sent" }}
              confirmLabel="Yes, it was sent"
              onCancel={() => setConfirm(null)}
              onDone={() => onDone(`${orderRef(r.orderId)} is marked as refunded.`)}
            >
              Only if <strong>{buyer}</strong> has already been sent <strong>{amount}</strong> by
              hand. This moves no money. It tells the buyer they&apos;ve been refunded and takes
              this off the list.
            </Confirm>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              {r.canRetry ? (
                <button type="button" className={bigButton} onClick={() => setConfirm("retry")}>
                  Try Paystack again
                </button>
              ) : null}
              <button type="button" className={bigSecondary} onClick={() => setConfirm("sent")}>
                Mark as sent
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function UnconfirmedCard({
  u,
  canAct,
  onDone,
}: {
  u: Unconfirmed;
  canAct: boolean;
  onDone: (message: string) => void;
}) {
  const [confirm, setConfirm] = useState<"release" | "refund" | null>(null);
  const store = u.store.name ?? "Store (deleted)";
  const buyer = u.buyer.name ?? u.buyer.email ?? "The buyer";
  const path = `/api/staff/disputes/${u.orderId}`;
  return (
    <Card title={<CardTitle name={store} orderId={u.orderId} />}>
      <dl>
        <Field label="Sent">{when(u.sentAt)}</Field>
        <Field label="Delivery">
          {u.sellerCarries ? "The seller delivers it" : (u.courierName ?? "Courier")}
          {u.sellerCarries
            ? ""
            : u.collectedAt
              ? `, collected ${when(u.collectedAt)}`
              : ", which never reported collecting it"}
          {u.trackingUrl ? (
            <>
              {" · "}
              <a href={u.trackingUrl} target="_blank" rel="noreferrer" className="underline">
                Tracking
              </a>
            </>
          ) : null}
        </Field>
        <Field label="Buyer">
          {buyer}
          {u.buyer.phone ? (
            <>
              {" · "}
              <a href={`tel:${u.buyer.phone.replace(/[^\d+]/g, "")}`} className="underline">
                {u.buyer.phone}
              </a>
            </>
          ) : null}
          {u.buyer.email && u.buyer.name ? ` · ${u.buyer.email}` : ""}
        </Field>
        <Field label="Buyer paid">{nairaFromKobo(u.totalKobo)}</Field>
        <Field label="Seller's share">{nairaFromKobo(u.sellerShareKobo)}</Field>
      </dl>
      {!canAct ? null : (
        <div className="mt-3">
          {confirm === "release" ? (
            <Confirm
              path={path}
              body={{ action: "release" }}
              confirmLabel={`Yes, pay ${nairaFromKobo(u.sellerShareKobo)}`}
              onCancel={() => setConfirm(null)}
              onDone={() => onDone(`Released ${orderRef(u.orderId)} to ${store}.`)}
            >
              Has {buyer} told you it arrived? This marks it delivered and pays{" "}
              <strong>{store}</strong> <strong>{nairaFromKobo(u.sellerShareKobo)}</strong>.{" "}
              <strong>This can&apos;t be undone.</strong>
            </Confirm>
          ) : confirm === "refund" ? (
            <Confirm
              path={path}
              body={{ action: "refund" }}
              confirmLabel={`Yes, refund ${nairaFromKobo(u.totalKobo)}`}
              onCancel={() => setConfirm(null)}
              onDone={(r) => onDone(refundMessage(u, r))}
            >
              Refund <strong>{buyer}</strong> <strong>{nairaFromKobo(u.totalKobo)}</strong>? The
              order is cancelled and {store} isn&apos;t paid for it.{" "}
              <strong>This can&apos;t be undone.</strong>
            </Confirm>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" className={bigButton} onClick={() => setConfirm("release")}>
                It arrived, pay seller
              </button>
              <button type="button" className={bigSecondary} onClick={() => setConfirm("refund")}>
                Refund buyer
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function UnpaidCard({
  u,
  canAct,
  onDone,
}: {
  u: Unpaid;
  canAct: boolean;
  onDone: (message: string) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const store = u.store.name ?? "Store (deleted)";
  const amount = nairaFromKobo(u.sellerShareKobo);
  return (
    <Card title={<CardTitle name={`${store} · ${amount}`} orderId={u.orderId} />}>
      <dl>
        <Field label="Delivered">{when(u.deliveredAt)}</Field>
        <Field label="Confirmed by">
          {u.decided
            ? "The buyer, their code, or staff"
            : "The courier only, and nobody reported it"}
        </Field>
      </dl>
      {!canAct ? null : (
        <div className="mt-3">
          {confirm ? (
            <Confirm
              path={`/api/staff/disputes/${u.orderId}`}
              body={{ action: "pay" }}
              confirmLabel={`Yes, pay ${amount}`}
              onCancel={() => setConfirm(false)}
              onDone={() => onDone(`${store}'s payout for ${orderRef(u.orderId)} has started.`)}
            >
              Pay <strong>{store}</strong> <strong>{amount}</strong>? We check with Paystack first
              that the buyer&apos;s money is really there.{" "}
              <strong>This can&apos;t be undone.</strong>
            </Confirm>
          ) : (
            <button type="button" className={bigButton} onClick={() => setConfirm(true)}>
              Pay seller
            </button>
          )}
        </div>
      )}
    </Card>
  );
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
          <span className="font-mono text-xs text-stone-500">{ref}</span>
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
    return `${ref} is declined, but the refund didn't go: ${refund.note ?? "Paystack couldn't do it"}. It's under Refunds to send.`;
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
          <span className="font-mono text-xs text-stone-500">{orderRef(p.orderId)}</span>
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
    <div className="space-y-3 rounded-lg border border-stone-300 bg-stone-50 p-3">
      <p className="text-[15px] leading-relaxed text-stone-900">{children}</p>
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

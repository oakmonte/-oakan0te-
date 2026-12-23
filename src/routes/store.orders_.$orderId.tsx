import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Copy, ExternalLink, MessageCircle, Phone, Share2 } from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { DeclineOrderSheet } from "@/components/orders/DeclineOrderSheet";
import { SelfDeliverySheet } from "@/components/orders/SelfDeliverySheet";
import { OrderTimeline, StatusChip } from "@/components/orders/order-ui";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { useActiveStore } from "@/hooks/use-own-store";
import { authedFetch } from "@/lib/authed-fetch";
import { formatOrderTime, nairaFromKobo } from "@/lib/order-format";
import { orderRef, type RefundState, type TimelineStep } from "@/lib/order-status";
import { DesktopPanel } from "@/components/store/DesktopPanel";
import { useHideStoreNav } from "@/components/store/store-nav";
import { AUTO_RELEASE_DAYS } from "@/lib/self-delivery";
import { CODE_LENGTH, REPORT_WINDOW_HOURS, formatCode, riderPage } from "@/lib/delivery-code";

// One order, from the seller's side: what to send, where, the money, what has
// happened so far, and what they can still do while it's paid and unsent --
// book the courier, deliver it themselves (optionally asking the buyer for
// more delivery money first), or decline it.
//
// A sub-route rather than a sheet over the list so an order has a URL of its
// own (to come back to, or for a future "new order" notification to open).
// Trailing underscore: it sits in the /store layout but not inside the list.
export const Route = createFileRoute("/store/orders_/$orderId")({
  // ?deliver=true: opened from the list's "Deliver myself", so the
  // self-delivery sheet comes up as soon as the order loads.
  validateSearch: (search: Record<string, unknown>): { deliver?: boolean } =>
    search.deliver === true || search.deliver === "true" ? { deliver: true } : {},
  component: StoreOrderPage,
});

type Detail = {
  id: string;
  storeId: string;
  status: string;
  createdAt: string;
  itemsKobo: number;
  deliveryKobo: number;
  platformFeeKobo: number;
  /** Commission their invite credit paid for them, once paid out. */
  commissionCreditKobo: number;
  totalKobo: number;
  shipTo: { name: string; phone: string; address: string };
  courierName: string | null;
  shipbubbleOrderId: string | null;
  trackingUrl: string | null;
  declineReason: string | null;
  buyerUsername: string | null;
  /** Placed from the seller's own account (trying their checkout). */
  ownOrder?: boolean;
  isGuest: boolean;
  payment: {
    method: string;
    status: string;
    amountKobo: number;
    confirmedAt: string | null;
  } | null;
  refund: RefundState;
  refundNote: string | null;
  timeline: TimelineStep[];
  items: {
    title: string;
    variant_label: string | null;
    image_url: string | null;
    unit_price_kobo: number;
    quantity: number;
    /** A piece the seller delivers themselves, the courier taking the rest. */
    selfDelivered?: boolean;
  }[];
  /** Their part of the delivery fee on such an order, in kobo. */
  sellerDeliveryKobo?: number;
  selfDelivered: boolean;
  deliveryTopUp: { amountKobo: number; status: "pending" | "paid" | "refunded" } | null;
  canShip: boolean;
  canDeliverMyself: boolean;
  canRequestFee: boolean;
  shipBlockedReason: string | null;
  canDecline: boolean;
  declineRefund: "paystack" | "manual" | "none" | null;
  /** Delivery still to confirm: show where the rider does it. */
  riderNeeded: boolean;
  /** A courier order's pickup PIN for the rider, until they've entered it. */
  pickup: { pin: string | null; collectedAt: string | null } | null;
  /** A courier delivery nobody confirmed with the code: paid once the buyer's
   *  report window closes, unless they report a problem. */
  payoutHold: {
    reportUntil: string | null;
    dispute: { note: string | null; at: string } | null;
  } | null;
  /** Paid and not sent yet (unsent-orders.ts). */
  unsent: { days: number; refundRequested: boolean } | null;
};

const HEADLINE: Record<string, { title: string; note: (o: Detail) => string }> = {
  awaiting_payment: {
    title: "Not paid yet",
    note: () =>
      "The buyer checked out but hasn't paid. Nothing to send yet: it moves to To ship once they pay. You can message them if they need a hand.",
  },
  awaiting_acceptance: {
    title: "Not paid yet",
    note: () => "The buyer hasn't paid yet. It moves to To ship once they pay.",
  },
  paid: {
    title: "Ready to ship",
    note: (o) => {
      if (!o.selfDelivered) {
        return "The buyer has paid. Book the courier, or deliver it yourself. When the rider comes, give them the pickup PIN below with the parcel.";
      }
      const extra = o.deliveryTopUp ? nairaFromKobo(o.deliveryTopUp.amountKobo) : null;
      if (o.deliveryTopUp?.status === "pending") {
        return `You're delivering this one. You asked the buyer for ${extra} more for delivery; they haven't paid it yet. Send it when you're ready.`;
      }
      if (o.deliveryTopUp?.status === "paid") {
        return `You're delivering this one. The buyer paid the extra ${extra} for delivery. Mark it on its way when you send it.`;
      }
      return "You're delivering this one. Mark it on its way when you send it.";
    },
  },
  shipped: {
    title: "On its way",
    note: (o) =>
      o.selfDelivered && o.payoutHold?.dispute
        ? "The buyer reported a problem, so this won't be paid automatically. Talk to them; it's paid once they give you their code or confirm, or Oakmonte settles it."
        : o.selfDelivered
          ? `You're delivering it. Enter the buyer's delivery code at oakmonte.store/rider (tap Deliver) and you're paid at once. Otherwise it's when they confirm they've got it, or automatically ${AUTO_RELEASE_DAYS} days after you sent it.`
          : `Handed to ${o.courierName ?? "the courier"}. If their rider enters the buyer's code, you're paid at once; if not, ${REPORT_WINDOW_HOURS} hours after the courier confirms delivery, unless the buyer reports a problem.`,
  },
  delivered: {
    title: "Delivered",
    note: (o) => {
      if (o.payoutHold?.dispute) {
        return "The buyer reported a problem, so your payout is on hold until it's sorted.";
      }
      if (o.payoutHold?.reportUntil) {
        return `The courier delivered it. Your payout goes out after ${formatOrderTime(o.payoutHold.reportUntil)}, unless the buyer reports a problem first.`;
      }
      return "Delivered, and your payout released.";
    },
  },
  declined: { title: "Declined", note: () => "You turned this order down." },
  cancelled: { title: "Cancelled", note: () => "This order was cancelled." },
};

function StoreOrderPage() {
  const { orderId } = Route.useParams();
  const { deliver } = Route.useSearch();
  // undefined = loading, null = not theirs (or not real).
  const [order, setOrder] = useState<Detail | null | undefined>(undefined);
  // Opened from a notification while the app was on another of their stores:
  // move to this order's, so Back leads to its order list, not the other's.
  const { setActiveId } = useActiveStore();
  const orderStoreId = order?.storeId;
  useEffect(() => {
    if (orderStoreId) setActiveId(orderStoreId);
  }, [orderStoreId, setActiveId]);
  // The Book courier / Decline bar takes the bottom of the screen.
  useHideStoreNav(!!order && (order.canShip || order.canDecline || order.canDeliverMyself));
  const [loadError, setLoadError] = useState(false);
  const [shipping, setShipping] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [declineOpen, setDeclineOpen] = useState(false);
  const closeDecline = useCallback(() => setDeclineOpen(false), []);
  useOverlayHistory(declineOpen, closeDecline);
  const [selfOpen, setSelfOpen] = useState(false);
  const closeSelf = useCallback(() => setSelfOpen(false), []);
  useOverlayHistory(selfOpen, closeSelf);
  // Once per visit, and only if the order can still go that way.
  const [autoOpened, setAutoOpened] = useState(false);
  useEffect(() => {
    if (!deliver || autoOpened || !order) return;
    setAutoOpened(true);
    if (order.canDeliverMyself && !order.selfDelivered) setSelfOpen(true);
  }, [deliver, autoOpened, order]);

  const load = useCallback(async () => {
    try {
      const res = await authedFetch(`/api/store/orders/${orderId}`);
      if (res.status === 404) {
        setOrder(null);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      setOrder((await res.json()) as Detail);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [orderId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function ship() {
    setActionError("");
    setNotice("");
    setShipping(true);
    try {
      const res = await authedFetch(`/api/store/orders/${orderId}/ship`, { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setActionError(body?.error ?? "Couldn't book the courier.");
        return;
      }
      setNotice("Courier booked. The order is on its way.");
      await load();
    } catch {
      setActionError("Couldn't reach Oakmonte. Check your connection.");
    } finally {
      setShipping(false);
    }
  }

  // Throws on failure so the sheet can show the message and stay open.
  async function selfDeliver(
    body: { action: "dispatch" } | { action: "request_fee"; naira: number },
  ) {
    let res: Response;
    try {
      res = await authedFetch(`/api/store/orders/${orderId}/self-deliver`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("Couldn't reach Oakmonte. Check your connection.");
    }
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(err?.error ?? "Couldn't update the order.");
    }
    setSelfOpen(false);
    setActionError("");
    setNotice(
      body.action === "dispatch"
        ? "Marked on its way. The buyer can see you're delivering it."
        : `Asked the buyer for ₦${body.naira.toLocaleString()} more for delivery. Send it once they've paid.`,
    );
    await load();
  }

  // Already committed to delivering it themselves: straight to "on its way".
  async function dispatch() {
    setActionError("");
    setNotice("");
    setShipping(true);
    try {
      await selfDeliver({ action: "dispatch" });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Couldn't update the order.");
    } finally {
      setShipping(false);
    }
  }

  // Throws on failure so the sheet can show the message and stay open.
  async function decline(reason: string) {
    let res: Response;
    try {
      res = await authedFetch(`/api/store/orders/${orderId}/decline`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
    } catch {
      throw new Error("Couldn't reach Oakmonte. Check your connection.");
    }
    const body = (await res.json().catch(() => null)) as {
      error?: string;
      refund?: "refunded" | "manual" | "none";
    } | null;
    if (!res.ok) throw new Error(body?.error ?? "Couldn't decline the order.");
    setDeclineOpen(false);
    setActionError("");
    setNotice(
      body?.refund === "refunded"
        ? "Order declined. The buyer's refund has gone to Paystack."
        : body?.refund === "manual"
          ? "Order declined. Oakmonte will send the buyer's refund by hand."
          : "Order declined.",
    );
    await load();
  }

  const header = (
    <div className="sticky top-14 z-20 flex h-14 items-center justify-between border-b border-sd-line bg-sd-surface/95 px-4 backdrop-blur">
      <BackButton
        icon="chevron"
        size={18}
        label="Orders"
        to={{ to: "/store/orders" }}
        alwaysShow
        className="-ml-1 flex h-11 items-center gap-0.5 text-sm text-sd-ink-muted"
      />
      <span className="text-[15px] font-semibold text-sd-ink">
        {order ? orderRef(order.id) : "Order"}
      </span>
      <span className="w-16" />
    </div>
  );

  if (order === undefined) {
    return (
      <div className="min-h-dvh bg-sd-bg">
        {header}
        {loadError ? (
          <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
            <p className="text-[14px] text-sd-ink-muted">Couldn't load this order.</p>
            <button
              type="button"
              onClick={() => void load()}
              className="oak-tap h-11 rounded-full bg-sd-soft px-6 text-[14px] font-semibold text-sd-ink"
            >
              Try again
            </button>
          </div>
        ) : (
          <DetailSkeleton />
        )}
      </div>
    );
  }

  if (order === null) {
    return (
      <div className="min-h-dvh bg-sd-bg">
        {header}
        <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
          <p className="sd-editorial text-[18px] text-sd-ink">Order not found</p>
          <p className="max-w-[260px] text-[13px] leading-relaxed text-sd-ink-muted">
            It isn't one of your store's orders, or the link is wrong.
          </p>
          <Link
            to="/store/orders"
            className="oak-tap mt-3 flex h-11 items-center rounded-full bg-sd-ink px-6 text-[14px] font-semibold text-sd-bg"
          >
            See your orders
          </Link>
        </div>
      </div>
    );
  }

  const headline = HEADLINE[order.status];
  const itemCount = order.items.reduce((n, it) => n + it.quantity, 0);
  const actions = order.canShip || order.canDecline || order.canDeliverMyself;
  const closed = order.status === "declined" || order.status === "cancelled";

  return (
    <div className="min-h-dvh bg-sd-bg">
      {header}
      <DesktopPanel narrow>
        <div
          className={`flex flex-col gap-3 px-4 pt-4 ${
            actions
              ? "pb-[calc(env(safe-area-inset-bottom)+11rem)]"
              : "pb-[calc(env(safe-area-inset-bottom)+2.5rem)]"
          }`}
        >
          {notice && (
            <p
              role="status"
              className="rounded-2xl bg-sd-soft px-4 py-3 text-[14px] text-sd-ink animate-in fade-in duration-300"
            >
              {notice}
            </p>
          )}

          <Section>
            <div className="flex items-center gap-2">
              <StatusChip status={order.status} side="seller" />
              <span className="text-[12.5px] text-sd-ink-muted">
                Placed {formatOrderTime(order.createdAt)}
              </span>
            </div>
            <p className="mt-3 text-[22px] font-semibold leading-tight tracking-[-0.01em] text-sd-ink">
              {headline?.title ?? order.status}
            </p>
            {headline && (
              <p className="mt-1 text-[14px] leading-relaxed text-sd-ink-muted">
                {headline.note(order)}
              </p>
            )}
            {order.trackingUrl && (
              <a
                href={order.trackingUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex h-10 items-center text-[14px] font-semibold text-sd-ink underline underline-offset-2"
              >
                Track delivery
              </a>
            )}
          </Section>

          {order.payoutHold?.dispute && (
            <Section title="The buyer's report">
              <p className="whitespace-pre-line text-[15px] leading-relaxed text-sd-ink">
                {order.payoutHold.dispute.note ?? "No details given."}
              </p>
              <p className="mt-2 text-[12.5px] text-sd-ink-muted">
                Sent {formatOrderTime(order.payoutHold.dispute.at)}. Talk to the buyer to sort it
                out; your payout goes out once they say it&apos;s fine, or Oakmonte settles it.
              </p>
            </Section>
          )}

          {order.status === "paid" && order.unsent && order.unsent.days >= 2 && (
            <Section
              title={
                order.unsent.refundRequested ? "The buyer asked for a refund" : "Waiting on you"
              }
            >
              <p className="text-[15px] leading-relaxed text-sd-ink">
                {order.unsent.refundRequested
                  ? `They paid ${order.unsent.days} days ago and it hasn't been sent, so they've asked Oakmonte for their money back. Send it now, or decline it below if you can't.`
                  : `The buyer paid ${order.unsent.days} days ago. Send it, or decline it below so they get their money back.`}
              </p>
              <p className="mt-2 text-[12.5px] text-sd-ink-muted">
                Orders left unsent may be refunded by Oakmonte.
              </p>
            </Section>
          )}

          {order.riderNeeded && <RiderSection order={order} onDelivered={load} />}

          {closed && (
            <Section title="Why it closed">
              <p className="text-[15px] leading-relaxed text-sd-ink">
                {order.declineReason ?? "No reason was recorded."}
              </p>
              {order.refund !== "none" && (
                <div className="mt-3 border-t border-sd-line pt-3">
                  <p className="text-[14px] font-semibold text-sd-ink">
                    {order.refund === "refunded" ? "Refunded" : "Refund pending"}
                  </p>
                  <p className="mt-0.5 text-[13.5px] leading-relaxed text-sd-ink-muted">
                    {order.refund === "refunded"
                      ? `The buyer's ${nairaFromKobo(order.payment?.amountKobo ?? order.totalKobo)} went back through Paystack. It can take a few working days to reach them.`
                      : `The buyer's ${nairaFromKobo(order.payment?.amountKobo ?? order.totalKobo)} hasn't gone back yet. Oakmonte is sending it by hand.`}
                  </p>
                  {order.refund === "owed" && order.refundNote && (
                    <p className="mt-1 text-[12.5px] text-sd-ink-faint">{order.refundNote}</p>
                  )}
                </div>
              )}
            </Section>
          )}

          <Section title="Timeline">
            <OrderTimeline steps={order.timeline} side="seller" />
          </Section>

          <Section title={`Items (${itemCount})`}>
            <div className="flex flex-col gap-3">
              {order.items.map((it, i) => (
                <div key={i} className="flex items-center gap-3">
                  <span className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-sd-soft">
                    {it.image_url && (
                      <img src={it.image_url} alt="" className="h-full w-full object-cover" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14.5px] text-sd-ink">{it.title}</p>
                    <p className="truncate text-[12.5px] text-sd-ink-muted">
                      {[it.variant_label, `Qty ${it.quantity}`].filter(Boolean).join(" · ")}
                    </p>
                    {it.selfDelivered && !order.selfDelivered && (
                      <p className="mt-0.5 text-[12.5px] font-semibold text-sd-accent-ink">
                        You deliver this
                      </p>
                    )}
                  </div>
                  <p className="text-[14.5px] tabular-nums text-sd-ink">
                    {nairaFromKobo(it.unit_price_kobo * it.quantity)}
                  </p>
                </div>
              ))}
            </div>
          </Section>

          <Section title="Payment">
            <Row label="Items" value={nairaFromKobo(order.itemsKobo)} />
            <Row
              label={`Delivery${
                order.selfDelivered
                  ? " · by you"
                  : order.courierName
                    ? ` · ${order.courierName}`
                    : ""
              }`}
              value={nairaFromKobo(order.deliveryKobo)}
            />
            {order.platformFeeKobo > 0 && (
              <Row label="Oakmonte fee" value={`−${nairaFromKobo(order.platformFeeKobo)}`} />
            )}
            <div className="mt-2 flex justify-between border-t border-sd-line pt-3 text-[15px] font-semibold text-sd-ink">
              <span>Paid by the buyer</span>
              <span className="tabular-nums">{nairaFromKobo(order.totalKobo)}</span>
            </div>
            <p className="mt-2 text-[12.5px] text-sd-ink-muted">{paymentLine(order)}</p>
            {order.commissionCreditKobo > 0 && (
              <p className="mt-1 text-[12.5px] text-sd-ink-muted">
                {nairaFromKobo(order.commissionCreditKobo)} of commission was covered by your invite
                credit.
              </p>
            )}
          </Section>

          <Section title="Deliver to">
            <p className="text-[15px] font-semibold text-sd-ink">{order.shipTo.name || "—"}</p>
            {order.shipTo.address && (
              <p className="mt-0.5 text-[14px] leading-relaxed text-sd-ink-muted">
                {order.shipTo.address}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {order.shipTo.phone && (
                <a
                  href={`tel:${order.shipTo.phone.replace(/[^\d+]/g, "")}`}
                  className="oak-tap flex h-10 items-center gap-1.5 rounded-full bg-sd-soft px-4 text-[13.5px] font-medium text-sd-ink"
                >
                  <Phone size={15} />
                  {order.shipTo.phone}
                </a>
              )}
              {order.shipTo.address && (
                <CopyButton text={order.shipTo.address} label="Copy address" />
              )}
              {order.buyerUsername && (
                <Link
                  to="/messages"
                  search={{ to: order.buyerUsername }}
                  className="oak-tap flex h-10 items-center gap-1.5 rounded-full bg-sd-soft px-4 text-[13.5px] font-medium text-sd-ink"
                >
                  <MessageCircle size={15} />
                  Message buyer
                </Link>
              )}
            </div>
            {order.ownOrder && (
              <p className="mt-3 text-[12.5px] text-sd-ink-muted">
                You placed this order from your own account, so there&apos;s no buyer to message.
              </p>
            )}
            {order.isGuest && (
              <p className="mt-3 text-[12.5px] text-sd-ink-muted">
                Checked out as a guest, so there's no Oakmonte account to message. Call or text the
                number above.
              </p>
            )}
          </Section>

          {order.selfDelivered && (
            <Section title="Delivery">
              <Row label="Method" value="You deliver it" />
              {order.deliveryTopUp && (
                <Row
                  label={
                    order.deliveryTopUp.status === "paid"
                      ? "Extra delivery fee · paid"
                      : order.deliveryTopUp.status === "refunded"
                        ? "Extra delivery fee · refunded"
                        : "Extra delivery fee · not paid yet"
                  }
                  value={nairaFromKobo(order.deliveryTopUp.amountKobo)}
                />
              )}
              <p className="mt-1 text-[12.5px] text-sd-ink-muted">
                The delivery fee is added to your payout, less Paystack&apos;s 1.5%.
              </p>
            </Section>
          )}

          {!order.selfDelivered && (order.courierName || order.shipbubbleOrderId) && (
            <Section title="Delivery">
              {order.courierName && <Row label="Courier" value={order.courierName} />}
              {!!order.sellerDeliveryKobo && (
                <>
                  <Row label="Your delivery fee" value={nairaFromKobo(order.sellerDeliveryKobo)} />
                  <p className="mt-1 text-[12.5px] text-sd-ink-muted">
                    You deliver the pieces marked &quot;You deliver this&quot;; the courier takes
                    the rest. Your fee is added to your payout, less Paystack&apos;s 1.5%.
                  </p>
                </>
              )}
              {order.shipbubbleOrderId && <Row label="Shipment" value={order.shipbubbleOrderId} />}
              {!order.shipbubbleOrderId && order.status === "paid" && (
                <p className="mt-1 text-[12.5px] text-sd-ink-muted">
                  The buyer picked this courier at checkout. Booking uses the same quote.
                </p>
              )}
            </Section>
          )}
        </div>

        {actions && (
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-sd-line bg-sd-surface/95 px-4 pt-3 backdrop-blur oak-safe-bottom">
            {actionError && (
              <p className="mb-2 text-center text-[13px] text-sd-danger-ink">{actionError}</p>
            )}
            {order.shipBlockedReason && (
              <p className="mb-2 text-center text-[13px] text-sd-ink-muted">
                {order.shipBlockedReason}
              </p>
            )}
            {order.selfDelivered ? (
              <div className="flex gap-2">
                {order.canDecline && (
                  <button
                    type="button"
                    onClick={() => {
                      setActionError("");
                      setDeclineOpen(true);
                    }}
                    disabled={shipping}
                    className="oak-tap h-12 shrink-0 rounded-full border border-sd-line px-5 text-[15px] font-semibold text-sd-danger-ink oak-motion-control active:scale-[0.98] disabled:opacity-50"
                  >
                    Decline
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void dispatch()}
                  disabled={!order.canDeliverMyself || shipping}
                  className="oak-tap h-12 min-w-0 flex-1 rounded-full bg-sd-ink text-[15px] font-semibold text-sd-bg oak-motion-control active:scale-[0.98] disabled:opacity-40"
                >
                  {shipping ? "Saving…" : "It's on its way"}
                </button>
              </div>
            ) : (
              <>
                <div className="flex gap-2">
                  {order.canDeliverMyself && (
                    <button
                      type="button"
                      onClick={() => {
                        setActionError("");
                        setSelfOpen(true);
                      }}
                      disabled={shipping}
                      className="oak-tap h-12 min-w-0 flex-1 rounded-full border border-sd-line text-[15px] font-semibold text-sd-ink oak-motion-control active:scale-[0.98] disabled:opacity-50"
                    >
                      Deliver it myself
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void ship()}
                    disabled={!order.canShip || shipping}
                    className="oak-tap h-12 min-w-0 flex-1 rounded-full bg-sd-ink text-[15px] font-semibold text-sd-bg oak-motion-control active:scale-[0.98] disabled:opacity-40"
                  >
                    {shipping ? "Booking courier…" : "Book courier"}
                  </button>
                </div>
                {order.canDecline && (
                  <button
                    type="button"
                    onClick={() => {
                      setActionError("");
                      setDeclineOpen(true);
                    }}
                    disabled={shipping}
                    className="oak-tap mx-auto mt-1 flex h-10 items-center px-4 text-[14px] font-semibold text-sd-danger-ink disabled:opacity-50"
                  >
                    Decline order
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {selfOpen && (
          <SelfDeliverySheet
            deliveryKobo={order.deliveryKobo}
            buyerName={order.shipTo.name}
            canRequestFee={order.canRequestFee}
            onDispatch={() => selfDeliver({ action: "dispatch" })}
            onRequestFee={(naira) => selfDeliver({ action: "request_fee", naira })}
            onClose={closeSelf}
          />
        )}

        {declineOpen && order.declineRefund && (
          <DeclineOrderSheet
            // The order total: an extra delivery fee paid on top is refunded too.
            totalKobo={order.totalKobo}
            itemCount={itemCount}
            refundMode={order.declineRefund}
            onConfirm={decline}
            onClose={closeDecline}
          />
        )}
      </DesktopPanel>
    </div>
  );
}

/** How the order gets confirmed at the door. Whoever delivers it for the
 *  seller (the courier's rider, or one of their own) enters the pickup PIN at
 *  oakmonte.store/rider under Collect, then the buyer's code under Deliver on
 *  the same phone. A seller handing it over in person types the buyer's code
 *  right here instead (delivery-code.ts). Rendered only after the order loads,
 *  in the browser. */
function RiderSection({ order, onDelivered }: { order: Detail; onDelivered: () => Promise<void> }) {
  const page = riderPage(window.location.origin);
  const bare = page.replace(/^https?:\/\//, "");
  const canShare = typeof navigator.share === "function";
  const byCourier = !order.selfDelivered && order.status === "shipped";
  const pickup = order.pickup;
  async function share() {
    try {
      const pin = pickup?.pin;
      await navigator.share({
        title: `Delivery for ${orderRef(order.id)}`,
        text: pin
          ? `Pickup PIN ${formatCode(pin)}. Open this page, tap Collect and enter it. At the buyer's door, tap Deliver on the same phone and enter the buyer's 6-digit code:`
          : "At the buyer's door, open this page, tap Deliver and enter the 6-digit code the buyer reads out:",
        url: page,
      });
    } catch {
      // Closed the share sheet: nothing to do.
    }
  }
  return (
    <Section title={pickup?.pin ? "Pickup PIN" : "Confirming delivery"}>
      {pickup?.pin && (
        <div className="mb-4">
          <p className="text-[28px] font-bold leading-none tracking-[0.08em] tabular-nums text-sd-ink">
            {formatCode(pickup.pin)}
          </p>
          <p className="mt-2 text-[14px] leading-relaxed text-sd-ink">
            Give this PIN to whoever delivers it, with the parcel. They enter it at {bare} under
            Collect, then at the door tap Deliver on the same phone and type the code the buyer
            reads out. That pays you at once.
          </p>
        </div>
      )}
      {pickup?.collectedAt && (
        <p className="mb-3 text-[14px] font-semibold text-sd-ink">
          Collected by the rider · {formatOrderTime(pickup.collectedAt)}
        </p>
      )}
      {byCourier && (
        <p className="mb-3 text-[12.5px] leading-relaxed text-sd-ink-muted">
          The steps are in the courier&apos;s delivery note too. If you can reach their rider, send
          them the page as well.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <CopyButton text={page} label="Copy page" />
        {canShare && (
          <button
            type="button"
            onClick={() => void share()}
            className="oak-tap flex h-10 items-center gap-1.5 rounded-full bg-sd-soft px-4 text-[13.5px] font-medium text-sd-ink"
          >
            <Share2 size={15} />
            Share
          </button>
        )}
        <a
          href={page}
          target="_blank"
          rel="noreferrer"
          className="oak-tap flex h-10 items-center gap-1.5 rounded-full bg-sd-soft px-4 text-[13.5px] font-medium text-sd-ink"
        >
          <ExternalLink size={15} />
          Open
        </a>
      </div>
      {!byCourier && <HandOverCode orderId={order.id} onDelivered={onDelivered} />}
    </Section>
  );
}

const SELLER_CODE_NOTES: Record<string, string> = {
  limited:
    'Too many wrong codes for this order. The buyer can tap "I\'ve received it" on their order page instead.',
  done: "This order is already confirmed.",
  closed: "This order was cancelled or refunded.",
  disputed: "The buyer reported a problem with this order. Talk to them to sort it out.",
  not_sent: "This order is booked with the courier: their rider confirms it.",
  no_code: "This order has no delivery code.",
  busy: "Couldn't check that code. Try again.",
};

/** Handing it over in person: the buyer reads out their code and the seller
 *  types it here. Confirms delivery and pays the seller at once. */
function HandOverCode({
  orderId,
  onDelivered,
}: {
  orderId: string;
  onDelivered: () => Promise<void>;
}) {
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const digits = code.replace(/\D/g, "");
  async function submit() {
    if (digits.length !== CODE_LENGTH || sending) return;
    setSending(true);
    setError("");
    try {
      const res = await authedFetch(`/api/store/orders/${orderId}/confirm-code`, {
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
        setCode("");
        await onDelivered();
        return;
      }
      if (body?.state === "wrong") {
        const left = body.triesLeft ?? 0;
        setError(`That's not the buyer's code. ${left} ${left === 1 ? "try" : "tries"} left.`);
      } else {
        setError(SELLER_CODE_NOTES[body?.state ?? "busy"] ?? SELLER_CODE_NOTES.busy);
      }
    } catch {
      setError("Couldn't reach Oakmonte. Check your connection.");
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="mt-4 border-t border-sd-line pt-4">
      <p className="text-[14px] font-semibold text-sd-ink">Handing it over yourself?</p>
      <p className="mt-1 text-[13px] leading-relaxed text-sd-ink-muted">
        Ask the buyer for their 6-digit delivery code and type it here. Only the buyer has it.
      </p>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          inputMode="numeric"
          autoComplete="off"
          aria-label="Buyer's delivery code"
          placeholder="000 000"
          value={code}
          onChange={(e) =>
            setCode(formatCode(e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH)))
          }
          className="h-11 min-w-0 flex-1 rounded-xl border border-sd-line bg-sd-surface px-3 text-[18px] font-semibold tracking-[0.12em] tabular-nums text-sd-ink outline-none focus:border-sd-ink"
        />
        <button
          type="submit"
          disabled={digits.length !== CODE_LENGTH || sending}
          className="oak-tap h-11 shrink-0 rounded-xl bg-sd-ink px-4 text-[14px] font-semibold text-sd-bg disabled:opacity-40"
        >
          {sending ? "Checking…" : "Confirm"}
        </button>
      </form>
      {error && <p className="mt-2 text-[13px] text-sd-danger-ink">{error}</p>}
    </div>
  );
}

function paymentLine(order: Detail): string {
  const p = order.payment;
  if (!p) return "No payment on record.";
  const via = p.method === "paystack" ? "Paystack" : "bank transfer";
  switch (p.status) {
    case "confirmed":
      return `Paid with ${via}${p.confirmedAt ? ` · ${formatOrderTime(p.confirmedAt)}` : ""}.`;
    case "refunded":
      return `Paid with ${via}, then refunded to the buyer.`;
    case "failed":
      return "The payment failed.";
    default:
      return "Not paid yet.";
  }
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-sd-line bg-sd-surface p-4">
      {title && <h2 className="mb-3 text-[13px] font-semibold text-sd-ink-muted">{title}</h2>}
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 py-1 text-[14px]">
      <span className="min-w-0 truncate text-sd-ink-muted">{label}</span>
      <span className="shrink-0 tabular-nums text-sd-ink">{value}</span>
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  // Clipboard access can be refused (permissions, an in-app browser); only
  // claim "Copied" when it actually worked.
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }
  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="oak-tap flex h-10 items-center gap-1.5 rounded-full bg-sd-soft px-4 text-[13.5px] font-medium text-sd-ink"
    >
      <Copy size={15} />
      {copied ? "Copied" : label}
    </button>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-4 pt-4" aria-label="Loading order">
      {[120, 180, 140].map((h, i) => (
        <div
          key={i}
          className="animate-pulse rounded-2xl border border-sd-line bg-sd-soft"
          style={{ height: h }}
        />
      ))}
    </div>
  );
}

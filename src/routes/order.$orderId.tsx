import { useEffect, useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { MessageCircle } from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { KeepOrderLink } from "@/components/orders/KeepOrderLink";
import { OrderTimeline, StatusChip } from "@/components/orders/order-ui";
import { useSession } from "@/hooks/use-session";
import { currentStoreHost } from "@/lib/store-host";
import { peekStorefrontPlace, type StorefrontPlace } from "@/lib/storefront-return";
import { authedFetch } from "@/lib/authed-fetch";
import { buyerAuthClient, useBuyerAccount } from "@/lib/buyer-session";
import { formatOrderTime, nairaFromKobo } from "@/lib/order-format";
import { orderRef, type RefundState, type TimelineStep } from "@/lib/order-status";
import { formatCode } from "@/lib/delivery-code";
import { removeFromCart } from "@/lib/cart";

export const Route = createFileRoute("/order/$orderId")({
  validateSearch: (s: Record<string, unknown>): { t?: string } => ({
    t: typeof s.t === "string" && s.t ? s.t : undefined,
  }),
  head: () => ({ meta: [{ title: "Your order — Oakmonte" }] }),
  component: OrderPage,
});

type OrderView = {
  id: string;
  status: string;
  itemsKobo: number;
  deliveryKobo: number;
  totalKobo: number;
  courierName: string | null;
  selfDelivered: boolean;
  deliveryTopUp: { amountKobo: number; status: "pending" | "paid" | "refunded" } | null;
  canPayTopUp: boolean;
  trackingUrl: string | null;
  /** The rider (once the courier assigns one) or the courier's line. */
  courierContact?: {
    riderName: string | null;
    riderPhone: string | null;
    courierPhone: string | null;
  } | null;
  storeName: string | null;
  sellerUsername: string | null;
  shipTo: { name: string; address: string };
  items: {
    title: string;
    variant_id: string | null;
    variant_label: string | null;
    image_url: string | null;
    unit_price_kobo: number;
    quantity: number;
  }[];
  createdAt: string;
  declineReason: string | null;
  refund: RefundState;
  refundKobo: number;
  timeline: TimelineStep[];
  viewerIsBuyer: boolean;
  /** The store's website (/shop/<store>), where its shoppers' Messages and
   *  orders live. */
  storeUsername: string | null;
  /** The 6-digit code the buyer gives at the door (delivery-code.ts), while
   *  the order is on its way to them. */
  deliveryCode: string | null;
  /** Delivered by the courier, no code entered: the seller is paid once the
   *  report window closes, unless the buyer reports a problem. */
  payoutHold: { reportUntil: string | null; reported: boolean; canReport: boolean } | null;
  /** Paid, not sent yet (unsent-orders.ts): after 7 days the buyer may ask
   *  Oakmonte for their money back. Asking refunds nothing by itself. */
  /** A seller-delivered order on its way, where the buyer may report a problem. */
  selfProblem: { reported: boolean } | null;
  unsent: {
    days: number;
    requestFrom: string;
    canRequest: boolean;
    requestedAt: string | null;
  } | null;
};

const STATUS: Record<string, { title: string; note: string }> = {
  awaiting_payment: {
    title: "Waiting for payment",
    note: "We haven't received your payment yet. If you've just paid, this updates in a moment. If you left the payment page, your cart still has these pieces: check out from there again.",
  },
  awaiting_acceptance: {
    title: "Waiting for payment",
    note: "We haven't received your payment yet. If you've just paid, this updates in a moment.",
  },
  paid: {
    title: "Payment received",
    note: "The seller is getting your order ready to hand to the courier.",
  },
  shipped: {
    title: "On its way",
    note: "Your order is with the courier. When it's in your hands, give the rider your delivery code.",
  },
  delivered: { title: "Delivered", note: "Your order has arrived. Enjoy it." },
  declined: { title: "Declined", note: "The seller couldn't fulfil this order." },
  cancelled: { title: "Cancelled", note: "This order was cancelled." },
};

// The seller delivering it themselves instead of a courier.
const SELF_DELIVERY_NOTE: Record<string, string> = {
  paid: "The seller is getting your order ready and will deliver it themselves.",
  shipped:
    "The seller is delivering this themselves. When it's in your hands, give them your delivery code.",
};

function OrderPage() {
  const { orderId } = Route.useParams();
  const { t } = Route.useSearch();
  const { user, loading: sessionLoading } = useSession();
  // The store whose own address this is (amaka.oakmonte.store), read after
  // mount so the server's HTML and the first client render agree.
  // Who asks for the order: a signed-in Oakmonte account as itself; anyone
  // else as the store's shopper -- the separate sign-in (email code) a store's
  // website keeps, which the app's own session knows nothing about. Without
  // this a shopper signed in on the store was treated as a stranger here.
  const sender = user && !user.is_anonymous ? undefined : buyerAuthClient();
  const [storeHost, setStoreHost] = useState<string | null>(null);
  // Signed in nowhere, on the app or the store: the link is all they have.
  const buyerEmail = useBuyerAccount();
  const guest = !sessionLoading && (!user || !!user.is_anonymous) && !buyerEmail;
  // Opened from a store's Messages -> Orders: Back goes back there.
  const [cameFrom, setCameFrom] = useState<StorefrontPlace | null>(null);
  useEffect(() => {
    setStoreHost(currentStoreHost());
    setCameFrom(peekStorefrontPlace());
  }, []);
  // undefined = loading, null = not found (or not theirs).
  const [order, setOrder] = useState<OrderView | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Waits for the session: a signed-in buyer opening their order without the
  // guest token is only recognised once their access token is attached, and
  // asking before that would flash "not found" at them.
  const userId = user?.id ?? null;
  useEffect(() => {
    if (sessionLoading) return;
    let cancelled = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const res = await authedFetch(
          `/api/orders/${orderId}${t ? `?t=${encodeURIComponent(t)}` : ""}`,
          {},
          sender,
        );
        if (cancelled) return;
        if (res.status === 404) {
          setOrder(null);
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as OrderView;
        if (cancelled) return;
        setOrder(body);
        setFailed(false);
        // Right after paying, the status can lag a few seconds behind Paystack.
        if (body.status === "awaiting_payment" && tries++ < 6) {
          timer = setTimeout(() => void load(), 4000);
        }
      } catch {
        if (!cancelled) setFailed(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [orderId, t, userId, sessionLoading, attempt, sender]);

  // Paid: its pieces leave the bag now, not when checkout started -- a buyer
  // who backed out of Paystack's page kept their bag to try again.
  const paidVariantIds =
    order && order.status !== "awaiting_payment" && order.status !== "awaiting_acceptance"
      ? order.items
          .map((i) => i.variant_id)
          .filter((v): v is string => !!v)
          .join(",")
      : "";
  useEffect(() => {
    if (paidVariantIds) removeFromCart(paidVariantIds.split(","));
  }, [paidVariantIds]);

  // A shopper of the store (not an Oakmonte account -- a guest, or the
  // anonymous session checkout signs them into), or anyone on the store's own
  // address: their messages and orders are on the store's site, and Back after
  // paying returns them there.
  const shopStore =
    order?.storeUsername && (storeHost || !user || user.is_anonymous) ? order.storeUsername : null;

  const baseStatus = order ? (STATUS[order.status] ?? { title: order.status, note: "" }) : null;
  const hold = order?.status === "delivered" ? order.payoutHold : null;
  const status =
    order && baseStatus && hold
      ? { ...baseStatus, note: holdNote(hold) }
      : order && baseStatus && order.selfDelivered && SELF_DELIVERY_NOTE[order.status]
        ? { ...baseStatus, note: SELF_DELIVERY_NOTE[order.status] }
        : baseStatus;

  // The extra delivery fee a self-delivering seller asked for: off to
  // Paystack, back to this page, which settles it on load.
  const [payingTopUp, setPayingTopUp] = useState(false);
  const [topUpError, setTopUpError] = useState<string | null>(null);
  async function payTopUp() {
    setPayingTopUp(true);
    setTopUpError(null);
    let leaving = false;
    try {
      const res = await authedFetch(
        `/api/orders/${orderId}/delivery-fee${t ? `?t=${encodeURIComponent(t)}` : ""}`,
        { method: "POST" },
        sender,
      );
      const body = (await res.json().catch(() => null)) as {
        authorizationUrl?: string;
        error?: string;
      } | null;
      if (!res.ok || !body?.authorizationUrl) {
        throw new Error(body?.error ?? "Couldn't open the payment. Try again.");
      }
      leaving = true;
      window.location.assign(body.authorizationUrl);
    } catch (err) {
      setTopUpError(err instanceof Error ? err.message : "Couldn't open the payment.");
    } finally {
      if (!leaving) setPayingTopUp(false);
    }
  }

  // "I've received it": marks the order delivered, which pays the seller
  // (delivery-release.server.ts). Without a tap, a courier's order is released
  // a week after the courier collected it; one the seller brings never is.
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  async function confirmReceived() {
    setConfirming(true);
    setConfirmError(null);
    try {
      const res = await authedFetch(
        `/api/orders/${orderId}/received${t ? `?t=${encodeURIComponent(t)}` : ""}`,
        { method: "POST" },
        sender,
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? "Couldn't update your order. Try again.");
      }
      setAttempt((a) => a + 1);
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : "Couldn't update your order.");
    } finally {
      setConfirming(false);
    }
  }

  // "Report a problem", in the window after a courier delivery nobody
  // confirmed with the code: holds the seller's payout (delivery-code.ts).
  const [reporting, setReporting] = useState(false);
  const [problem, setProblem] = useState("");
  const [sendingProblem, setSendingProblem] = useState(false);
  const [problemError, setProblemError] = useState<string | null>(null);
  async function sendProblem() {
    setSendingProblem(true);
    setProblemError(null);
    try {
      const res = await authedFetch(
        `/api/orders/${orderId}/problem${t ? `?t=${encodeURIComponent(t)}` : ""}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: problem }),
        },
        sender,
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? "Couldn't send your report. Try again.");
      }
      setReporting(false);
      setProblem("");
      setAttempt((a) => a + 1);
    } catch (err) {
      setProblemError(err instanceof Error ? err.message : "Couldn't send your report.");
    } finally {
      setSendingProblem(false);
    }
  }

  // "Ask for a refund" on a paid order the seller hasn't sent in 7 days. It
  // puts the order in front of Oakmonte; it doesn't refund by itself.
  const [asking, setAsking] = useState(false);
  const [askText, setAskText] = useState("");
  const [sendingAsk, setSendingAsk] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  async function sendRefundRequest() {
    setSendingAsk(true);
    setAskError(null);
    try {
      const res = await authedFetch(
        `/api/orders/${orderId}/refund-request${t ? `?t=${encodeURIComponent(t)}` : ""}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: askText }),
        },
        sender,
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? "Couldn't send your request. Try again.");
      }
      setAsking(false);
      setAskText("");
      setAttempt((a) => a + 1);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : "Couldn't send your request.");
    } finally {
      setSendingAsk(false);
    }
  }

  return (
    <div className="min-h-dvh bg-chat-bg pb-[calc(env(safe-area-inset-bottom)+2rem)] text-chat-text">
      {/* Desktop: the same outlined panel as the seller dashboard (DesktopPanel),
          in this page's chat tokens. overflow-clip, not hidden, so the header
          still sticks while the page scrolls. */}
      <div className="mx-auto w-full max-w-[560px] md:mt-6 md:max-w-[720px] md:overflow-clip md:rounded-[28px] md:border md:border-chat-border md:shadow-[0_24px_60px_-30px_rgba(0,0,0,0.35)]">
        <header className="sticky top-0 z-20 bg-chat-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
          <div className="flex h-14 items-center gap-1 px-4">
            <BackButton
              // A signed-in buyer came from (or belongs in) their order list;
              // a guest arriving from the checkout link goes to the feed --
              // or, on a store's own address, to the store (the root route
              // sends the feed's /home there).
              to={
                cameFrom
                  ? { to: "/shop/$storeUsername", params: { storeUsername: cameFrom.store } }
                  : shopStore
                    ? {
                        to: "/shop/$storeUsername",
                        params: { storeUsername: shopStore },
                        search: order?.viewerIsBuyer ? { tab: "messages", folder: "orders" } : {},
                      }
                    : order?.viewerIsBuyer
                      ? { to: "/orders" }
                      : undefined
              }
              className="-ml-2.5 grid h-11 w-11 place-items-center rounded-full active:bg-chat-text/10"
            />
            <h1 className="text-[22px] font-bold tracking-[-0.02em]">Your order</h1>
            {order && (
              <span className="ml-auto text-[13px] tabular-nums text-chat-muted">
                {orderRef(order.id)}
              </span>
            )}
          </div>
        </header>

        <div className="px-4 pt-2">
          {order === undefined && failed && (
            <div className="flex flex-col items-center gap-3 pt-16 text-center">
              <p className="text-[15px] text-chat-muted">Couldn&apos;t load this order.</p>
              <button
                type="button"
                onClick={() => {
                  setFailed(false);
                  setAttempt((n) => n + 1);
                }}
                className="h-11 rounded-full bg-chat-soft px-6 text-[14px] font-semibold active:scale-[0.98]"
              >
                Try again
              </button>
            </div>
          )}
          {order === undefined && !failed && <PageSkeleton />}
          {order === null && (
            <div className="flex flex-col items-center pt-16 text-center">
              <p className="text-[18px] font-bold">We couldn&apos;t find this order</p>
              <p className="mt-2 max-w-[300px] text-[14px] leading-relaxed text-chat-muted">
                {user
                  ? "It isn't on your account. If you checked out as a guest, open the link you were given at checkout."
                  : "Open the link you were given at checkout, or sign in if you placed it with your account."}
              </p>
              {storeHost ? (
                <Link
                  to="/shop/$storeUsername"
                  params={{ storeUsername: storeHost }}
                  className="mt-6 flex h-12 items-center rounded-full bg-chat-text px-8 text-[16px] font-semibold text-chat-inverse"
                >
                  Back to the store
                </Link>
              ) : user ? (
                <Link
                  to="/orders"
                  className="mt-6 flex h-12 items-center rounded-full bg-chat-text px-8 text-[16px] font-semibold text-chat-inverse"
                >
                  See your orders
                </Link>
              ) : (
                <Link
                  to="/sign-in"
                  className="mt-6 flex h-12 items-center rounded-full bg-chat-text px-8 text-[16px] font-semibold text-chat-inverse"
                >
                  Sign in
                </Link>
              )}
            </div>
          )}

          {order && status && (
            <div className="flex flex-col gap-3 animate-in fade-in duration-300">
              <Card>
                <div className="flex items-center gap-2">
                  <StatusChip status={order.status} side="buyer" />
                  <span className="text-[12.5px] text-chat-muted">
                    Placed {formatOrderTime(order.createdAt)}
                  </span>
                </div>
                <p className="mt-3 text-[22px] font-bold leading-tight tracking-[-0.01em]">
                  {status.title}
                </p>
                {status.note && (
                  <p className="mt-1 text-[14px] leading-relaxed text-chat-muted">{status.note}</p>
                )}
                {order.trackingUrl && (
                  <a
                    href={order.trackingUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-4 flex h-11 items-center justify-center rounded-full bg-chat-text text-[15px] font-semibold text-chat-inverse active:scale-[0.98]"
                  >
                    Track your delivery
                  </a>
                )}
                {order.status === "shipped" && order.courierContact && (
                  <div className="mt-3 space-y-1 text-center text-[14px] text-chat-muted">
                    {order.courierContact.riderPhone && (
                      <p>
                        Your rider
                        {order.courierContact.riderName
                          ? `, ${order.courierContact.riderName}`
                          : ""}
                        :{" "}
                        <a
                          href={`tel:${order.courierContact.riderPhone.replace(/[^\d+]/g, "")}`}
                          className="font-semibold text-chat-text underline underline-offset-2"
                        >
                          {order.courierContact.riderPhone}
                        </a>
                      </p>
                    )}
                    {order.courierContact.courierPhone && (
                      <p>
                        {order.courierName ?? "The courier"}:{" "}
                        <a
                          href={`tel:${order.courierContact.courierPhone.replace(/[^\d+]/g, "")}`}
                          className="font-semibold text-chat-text underline underline-offset-2"
                        >
                          {order.courierContact.courierPhone}
                        </a>
                      </p>
                    )}
                  </div>
                )}
                {order.status === "shipped" && (
                  <>
                    <button
                      type="button"
                      onClick={() => void confirmReceived()}
                      disabled={confirming}
                      className="mt-3 flex h-11 w-full items-center justify-center rounded-full border border-chat-border text-[15px] font-semibold active:scale-[0.98] disabled:opacity-50"
                    >
                      {confirming ? "Updating…" : "I've received it"}
                    </button>
                    {confirmError && (
                      <p className="mt-2 text-center text-[13px] text-chat-muted">{confirmError}</p>
                    )}
                    {order.selfProblem?.reported && (
                      <p className="mt-3 text-[14px] leading-relaxed text-chat-muted">
                        You reported a problem, so the seller isn&apos;t paid until Oakmonte sorts
                        it out. Message the seller below in the meantime.
                      </p>
                    )}
                    {order.selfProblem && !order.selfProblem.reported && !reporting && (
                      <button
                        type="button"
                        onClick={() => setReporting(true)}
                        className="mt-2 flex h-11 w-full items-center justify-center text-[14px] font-semibold text-chat-muted active:opacity-70"
                      >
                        Report a problem
                      </button>
                    )}
                    {order.selfProblem && !order.selfProblem.reported && reporting && (
                      <div className="mt-3 flex flex-col gap-2">
                        <textarea
                          value={problem}
                          onChange={(e) => setProblem(e.target.value.slice(0, 1000))}
                          rows={4}
                          autoFocus
                          placeholder="What's wrong? For example: it never arrived, or the seller stopped replying."
                          className="w-full resize-none rounded-2xl border border-chat-border bg-chat-bg p-3 text-[16px] leading-snug outline-none placeholder:text-chat-faint focus:border-chat-text"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setReporting(false);
                              setProblemError(null);
                            }}
                            className="flex h-11 flex-1 items-center justify-center rounded-full bg-chat-soft text-[15px] font-semibold active:scale-[0.98]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void sendProblem()}
                            disabled={sendingProblem || problem.trim().length < 3}
                            className="flex h-11 flex-1 items-center justify-center rounded-full bg-chat-text text-[15px] font-semibold text-chat-inverse active:scale-[0.98] disabled:opacity-40"
                          >
                            {sendingProblem ? "Sending…" : "Send report"}
                          </button>
                        </div>
                        {problemError && (
                          <p className="text-center text-[13px] text-chat-muted">{problemError}</p>
                        )}
                      </div>
                    )}
                  </>
                )}
                {hold && (hold.canReport || hold.reported) && (
                  <>
                    <button
                      type="button"
                      onClick={() => void confirmReceived()}
                      disabled={confirming}
                      className="mt-4 flex h-11 w-full items-center justify-center rounded-full bg-chat-text text-[15px] font-semibold text-chat-inverse active:scale-[0.98] disabled:opacity-50"
                    >
                      {confirming
                        ? "Updating…"
                        : hold.reported
                          ? "It's sorted, pay the seller"
                          : "Everything's fine"}
                    </button>
                    {confirmError && (
                      <p className="mt-2 text-center text-[13px] text-chat-muted">{confirmError}</p>
                    )}
                    {hold.canReport && !reporting && (
                      <button
                        type="button"
                        onClick={() => setReporting(true)}
                        className="mt-2 flex h-11 w-full items-center justify-center rounded-full border border-chat-border text-[15px] font-semibold active:scale-[0.98]"
                      >
                        Report a problem
                      </button>
                    )}
                    {hold.canReport && reporting && (
                      <div className="mt-3 flex flex-col gap-2">
                        <textarea
                          value={problem}
                          onChange={(e) => setProblem(e.target.value.slice(0, 1000))}
                          rows={4}
                          autoFocus
                          placeholder="What's wrong? For example: it never arrived, it's damaged, or it's not what I ordered."
                          className="w-full resize-none rounded-2xl border border-chat-border bg-chat-bg p-3 text-[16px] leading-snug outline-none placeholder:text-chat-faint focus:border-chat-text"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setReporting(false);
                              setProblemError(null);
                            }}
                            className="flex h-11 flex-1 items-center justify-center rounded-full bg-chat-soft text-[15px] font-semibold active:scale-[0.98]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void sendProblem()}
                            disabled={sendingProblem || problem.trim().length < 3}
                            className="flex h-11 flex-1 items-center justify-center rounded-full bg-chat-text text-[15px] font-semibold text-chat-inverse active:scale-[0.98] disabled:opacity-40"
                          >
                            {sendingProblem ? "Sending…" : "Send report"}
                          </button>
                        </div>
                        {problemError && (
                          <p className="text-center text-[13px] text-chat-muted">{problemError}</p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </Card>

              {guest && t && (order.status === "paid" || order.status === "shipped") && (
                <KeepOrderLink
                  path={`/order/${order.id}?t=${encodeURIComponent(t)}`}
                  orderName={orderRef(order.id)}
                  storeName={order.storeName}
                />
              )}

              {order.deliveryCode && (
                <Card title="Your delivery code">
                  <p className="text-[34px] font-bold leading-none tracking-[0.18em] tabular-nums">
                    {formatCode(order.deliveryCode)}
                  </p>
                  <p className="mt-3 text-[14px] leading-relaxed text-chat-muted">
                    Give it to whoever hands you your order, once it&apos;s in your hands, never
                    before. It confirms the delivery and releases the seller&apos;s payment.
                  </p>
                </Card>
              )}

              {order.status === "paid" && order.unsent && order.unsent.days >= 2 && (
                <Card title="Still waiting?">
                  {order.unsent.requestedAt ? (
                    <p className="text-[15px] leading-relaxed">
                      You asked for your money back ({formatOrderTime(order.unsent.requestedAt)}).
                      Oakmonte is looking at it, and the seller has been told. If they send it in
                      the meantime, you&apos;ll see it here.
                    </p>
                  ) : order.unsent.canRequest ? (
                    <>
                      <p className="text-[15px] leading-relaxed">
                        You paid {order.unsent.days} days ago and {order.storeName ?? "the seller"}{" "}
                        hasn&apos;t sent it yet. Your money is still held by Oakmonte, not the
                        seller. You can ask us to give it back.
                      </p>
                      {!asking ? (
                        <button
                          type="button"
                          onClick={() => setAsking(true)}
                          className="mt-3 flex h-11 w-full items-center justify-center rounded-full border border-chat-border text-[15px] font-semibold active:scale-[0.98]"
                        >
                          Ask for a refund
                        </button>
                      ) : (
                        <div className="mt-3 flex flex-col gap-2">
                          <textarea
                            value={askText}
                            onChange={(e) => setAskText(e.target.value.slice(0, 1000))}
                            rows={3}
                            autoFocus
                            placeholder="Anything we should know? (optional)"
                            className="w-full resize-none rounded-2xl border border-chat-border bg-chat-bg p-3 text-[16px] leading-snug outline-none placeholder:text-chat-faint focus:border-chat-text"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setAsking(false);
                                setAskError(null);
                              }}
                              className="flex h-11 flex-1 items-center justify-center rounded-full bg-chat-soft text-[15px] font-semibold active:scale-[0.98]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => void sendRefundRequest()}
                              disabled={sendingAsk}
                              className="flex h-11 flex-1 items-center justify-center rounded-full bg-chat-text text-[15px] font-semibold text-chat-inverse active:scale-[0.98] disabled:opacity-40"
                            >
                              {sendingAsk ? "Sending…" : "Send request"}
                            </button>
                          </div>
                        </div>
                      )}
                      {askError && (
                        <p className="mt-2 text-center text-[13px] text-chat-muted">{askError}</p>
                      )}
                    </>
                  ) : (
                    <p className="text-[15px] leading-relaxed">
                      You paid {order.unsent.days} days ago and it hasn&apos;t been sent yet.
                      We&apos;ve reminded the seller. Your money is held by Oakmonte, not the
                      seller; if it still hasn&apos;t been sent by{" "}
                      {formatOrderTime(order.unsent.requestFrom)}, you can ask us for it back here.
                    </p>
                  )}
                </Card>
              )}

              {order.deliveryTopUp?.status === "pending" && order.canPayTopUp && (
                <Card title="Extra delivery fee">
                  <p className="text-[15px] leading-relaxed">
                    {order.storeName ?? "The seller"} is delivering this themselves and has asked
                    for {nairaFromKobo(order.deliveryTopUp.amountKobo)} more for delivery.
                  </p>
                  <button
                    type="button"
                    onClick={() => void payTopUp()}
                    disabled={payingTopUp}
                    className="mt-3 flex h-11 w-full items-center justify-center rounded-full bg-chat-text text-[15px] font-semibold text-chat-inverse active:scale-[0.98] disabled:opacity-50"
                  >
                    {payingTopUp
                      ? "Opening payment…"
                      : `Pay ${nairaFromKobo(order.deliveryTopUp.amountKobo)}`}
                  </button>
                  {topUpError && (
                    <p className="mt-2 text-center text-[13px] text-chat-muted">{topUpError}</p>
                  )}
                  {order.sellerUsername && (
                    <p className="mt-2 text-[13px] leading-relaxed text-chat-muted">
                      Not sure about it? Message the seller before you pay.
                    </p>
                  )}
                </Card>
              )}

              {order.declineReason && (
                <Card title="Why it was cancelled">
                  <p className="text-[15px] leading-relaxed">{order.declineReason}</p>
                </Card>
              )}

              {order.refund !== "none" && (
                <Card title="Your refund">
                  <p className="text-[15px] font-semibold">
                    {order.refund === "refunded"
                      ? `${nairaFromKobo(order.refundKobo)} refund started`
                      : `${nairaFromKobo(order.refundKobo)} to be refunded`}
                  </p>
                  <p className="mt-1 text-[14px] leading-relaxed text-chat-muted">
                    {order.refund === "refunded"
                      ? "It goes back to the card or account you paid with. Banks can take a few working days to show it."
                      : "Oakmonte is sending it back to you by hand. If it hasn't arrived in a few working days, message us from Messages and mention this order's number."}
                  </p>
                </Card>
              )}

              <Card title="Progress">
                <OrderTimeline steps={order.timeline} side="buyer" />
              </Card>

              <Card>
                {order.storeName && (
                  <p className="mb-3 text-[13px] text-chat-muted">From {order.storeName}</p>
                )}
                <div className="flex flex-col gap-3">
                  {order.items.map((it, i) => (
                    <div key={i} className="flex items-center gap-3">
                      <span className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-chat-soft">
                        {it.image_url && (
                          <img src={it.image_url} alt="" className="h-full w-full object-cover" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px]">{it.title}</p>
                        <p className="truncate text-[13px] text-chat-muted">
                          {[it.variant_label, it.quantity > 1 ? `Qty ${it.quantity}` : null]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <p className="text-[15px] tabular-nums">
                        {nairaFromKobo(it.unit_price_kobo * it.quantity)}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex justify-between border-t border-chat-border pt-3 text-[14px] text-chat-muted">
                  <span>
                    Delivery
                    {order.selfDelivered
                      ? " (by the seller)"
                      : order.courierName
                        ? ` (${order.courierName})`
                        : ""}
                  </span>
                  <span className="tabular-nums">{nairaFromKobo(order.deliveryKobo)}</span>
                </div>
                <div className="mt-1.5 flex justify-between text-[16px] font-semibold">
                  <span>Total</span>
                  <span className="tabular-nums">{nairaFromKobo(order.totalKobo)}</span>
                </div>
              </Card>

              <Card title="Delivering to">
                <p className="text-[15px]">{order.shipTo.name}</p>
                <p className="mt-0.5 text-[14px] leading-relaxed text-chat-muted">
                  {order.shipTo.address}
                </p>
              </Card>

              <Card title="Need help with this order?">
                <p className="text-[14px] leading-relaxed text-chat-muted">
                  Message {order.storeName ?? "the seller"} and mention {orderRef(order.id)}.
                </p>
                {shopStore ? (
                  // The store's own Messages tab, where its shoppers (signed
                  // in or not) talk to the seller. Oakmonte's sign-in is for
                  // sellers, not them.
                  <Link
                    to="/shop/$storeUsername"
                    params={{ storeUsername: shopStore }}
                    search={{ tab: "messages" }}
                    className="mt-3 flex h-11 items-center justify-center gap-2 rounded-full bg-chat-soft text-[15px] font-semibold active:scale-[0.98]"
                  >
                    <MessageCircle size={17} />
                    Message the seller
                  </Link>
                ) : user && order.sellerUsername ? (
                  <Link
                    to="/messages"
                    search={{ to: order.sellerUsername }}
                    className="mt-3 flex h-11 items-center justify-center gap-2 rounded-full bg-chat-soft text-[15px] font-semibold active:scale-[0.98]"
                  >
                    <MessageCircle size={17} />
                    Message the seller
                  </Link>
                ) : user ? (
                  <Link
                    to="/messages"
                    className="mt-3 flex h-11 items-center justify-center gap-2 rounded-full bg-chat-soft text-[15px] font-semibold active:scale-[0.98]"
                  >
                    <MessageCircle size={17} />
                    Message Oakmonte
                  </Link>
                ) : (
                  <Link
                    to="/sign-in"
                    className="mt-3 flex h-11 items-center justify-center rounded-full bg-chat-soft text-[15px] font-semibold active:scale-[0.98]"
                  >
                    Sign in to message the seller
                  </Link>
                )}
              </Card>

              {order.viewerIsBuyer && shopStore ? (
                <Link
                  to="/shop/$storeUsername"
                  params={{ storeUsername: shopStore }}
                  search={{ tab: "messages", folder: "orders" }}
                  className="flex h-11 items-center justify-center text-[14px] text-chat-muted underline underline-offset-2"
                >
                  All your orders from {order.storeName ?? "this store"}
                </Link>
              ) : order.viewerIsBuyer ? (
                <Link
                  to="/orders"
                  className="flex h-11 items-center justify-center text-[14px] text-chat-muted underline underline-offset-2"
                >
                  All your orders
                </Link>
              ) : (
                <p className="px-1 text-[13px] leading-relaxed text-chat-faint">
                  Save this page&apos;s link to check your order again. Guest orders aren&apos;t
                  listed anywhere else.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The delivered note while the seller's payment waits on the buyer. */
function holdNote(hold: NonNullable<OrderView["payoutHold"]>): string {
  if (hold.reported) {
    return "You reported a problem, so the seller's payment is on hold until it's sorted. Message the seller below about it.";
  }
  if (hold.canReport && hold.reportUntil) {
    return `The courier says it's been delivered. If anything's wrong, report it by ${formatOrderTime(hold.reportUntil)}; after that the seller is paid.`;
  }
  return "Your order has arrived. Enjoy it.";
}

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    // Outlined and a step lighter than the page, so each box reads as one
    // on a black phone screen (bg-chat-surface alone all but vanished).
    <section className="rounded-[20px] border border-chat-border bg-chat-elevated p-4">
      {title && <h2 className="mb-3 text-[13px] font-semibold text-chat-muted">{title}</h2>}
      {children}
    </section>
  );
}

function PageSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-label="Loading your order">
      {[132, 176, 150].map((h, i) => (
        <div
          key={i}
          className="animate-pulse rounded-[20px] border border-chat-border bg-chat-elevated"
          style={{ height: h }}
        />
      ))}
    </div>
  );
}

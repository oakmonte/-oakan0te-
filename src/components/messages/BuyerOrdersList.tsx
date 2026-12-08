import { useCallback, useEffect, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { DeliveryCodeLine, RefundChip, StatusChip } from "@/components/orders/order-ui";
import { authedFetch } from "@/lib/authed-fetch";
import { storefrontAuthClient, useStorefrontChat } from "@/lib/buyer-session";
import { formatOrderTime, nairaFromKobo } from "@/lib/order-format";
import type { RefundState } from "@/lib/order-status";
import { TabPreview } from "./TabPreview";
import { rememberStorefrontPlace, storeOfShopPath } from "@/lib/storefront-return";

type BuyerOrder = {
  id: string;
  token: string | null;
  status: string;
  totalKobo: number;
  createdAt: string;
  itemCount: number;
  firstItem: { title: string; variantLabel: string | null; imageUrl: string | null } | null;
  refund: RefundState;
  /** What the buyer gives the rider at the door, while it's on its way. */
  deliveryCode: string | null;
};

/** Messages -> Orders for a shopper on a store's website: the orders they've
 *  placed with this store, read as the storefront's buyer (anonymous for a
 *  guest or the seller trying their own store, buyer-session.ts) -- the same
 *  buyer checkout placed them as. Each opens its order page with the order's
 *  link token, which is what lets an anonymous buyer's order open. */
export function BuyerOrdersList({ storeId }: { storeId?: string }) {
  const chat = useStorefrontChat();
  const ready = chat ? chat.ready : true;
  const client = storefrontAuthClient(chat);
  const [orders, setOrders] = useState<BuyerOrder[] | null>(null);
  const [failed, setFailed] = useState(false);
  // On a store's website (/shop/<store>), so an order's Back returns here.
  const store = useRouterState({ select: (s) => storeOfShopPath(s.location.pathname) });

  const load = useCallback(async () => {
    try {
      const qs = storeId ? `?storeId=${encodeURIComponent(storeId)}` : "";
      const res = await authedFetch(`/api/orders/mine${qs}`, {}, client);
      // No buyer session yet means no orders yet.
      if (res.status === 401) {
        setOrders([]);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { orders: BuyerOrder[] };
      setOrders(body.orders);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [storeId, client]);

  // Reloads when the buyer signs in (chat.me changes; buyer-session.ts).
  const me = chat?.me;
  useEffect(() => {
    if (ready) void load();
  }, [ready, load, me]);

  if (failed && orders === null) {
    return (
      <div className="flex flex-col items-center gap-3 px-8 pt-16 text-center">
        <p className="text-[15px] text-chat-muted">Couldn&apos;t load your orders.</p>
        <button
          type="button"
          onClick={() => void load()}
          className="h-11 rounded-full bg-chat-soft px-6 text-[14px] font-semibold text-chat-text active:scale-[0.98]"
        >
          Try again
        </button>
      </div>
    );
  }
  if (orders === null) {
    return (
      <div className="flex flex-col gap-3 px-4 pt-4">
        {[0, 1].map((i) => (
          <div key={i} className="h-[72px] animate-pulse rounded-2xl bg-chat-soft" />
        ))}
      </div>
    );
  }
  if (orders.length === 0) return <TabPreview tab="orders" buyer />;

  return (
    <ul className="flex flex-col px-4 pt-1 animate-in fade-in duration-300">
      {orders.map((o) => (
        <li key={o.id}>
          <Link
            to="/order/$orderId"
            params={{ orderId: o.id }}
            search={o.token ? { t: o.token } : {}}
            onClick={() => {
              if (store) rememberStorefrontPlace({ store, tab: "messages", folder: "orders" });
            }}
            className="flex items-center gap-3 border-b border-chat-border py-3.5 active:opacity-70"
          >
            <span className="h-14 w-14 shrink-0 overflow-hidden rounded-2xl bg-chat-soft">
              {o.firstItem?.imageUrl && (
                <img
                  src={o.firstItem.imageUrl}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold text-chat-text">
                {o.firstItem?.title ?? "Order"}
                {o.itemCount > 1 && (
                  <span className="font-normal text-chat-muted"> + {o.itemCount - 1} more</span>
                )}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <StatusChip status={o.status} side="buyer" />
                <RefundChip refund={o.refund} side="buyer" />
                <span className="text-[12.5px] text-chat-muted">
                  {formatOrderTime(o.createdAt)}
                </span>
              </div>
              {o.deliveryCode && <DeliveryCodeLine code={o.deliveryCode} />}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <span className="text-[14.5px] font-semibold tabular-nums text-chat-text">
                {nairaFromKobo(o.totalKobo)}
              </span>
              <ChevronRight size={18} className="text-chat-faint" />
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

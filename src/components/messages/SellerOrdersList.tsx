import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { RefundChip, StatusChip } from "@/components/orders/order-ui";
import { authedFetch } from "@/lib/authed-fetch";
import { formatOrderTime, nairaFromKobo } from "@/lib/order-format";
import type { RefundState } from "@/lib/order-status";
import { TabPreview } from "./TabPreview";

type SellerOrder = {
  id: string;
  status: string;
  total_kobo: number;
  created_at: string;
  refund: RefundState;
  items: { title: string; variant_label: string | null; image_url: string | null }[];
};

/** Messages -> Orders in the seller's app: every order placed with their
 *  store, newest first, unpaid checkouts included (marked "Not paid") so the
 *  seller sees who's buying before the money is in. Each opens the
 *  dashboard's order page, where the work on it is done. */
export function SellerOrdersList() {
  const [orders, setOrders] = useState<SellerOrder[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await authedFetch("/api/store/orders?tab=all");
      // Signed out, or no store yet: nothing to list.
      if (res.status === 401) {
        setOrders([]);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { orders: SellerOrder[] };
      setOrders(body.orders);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
  if (orders.length === 0) return <TabPreview tab="orders" buyer={false} />;

  return (
    <ul className="flex flex-col px-4 pt-1 animate-in fade-in duration-300">
      {orders.map((o) => {
        const first = o.items[0];
        return (
          <li key={o.id}>
            <Link
              to="/store/orders/$orderId"
              params={{ orderId: o.id }}
              className="flex items-center gap-3 border-b border-chat-border py-3.5 active:opacity-70"
            >
              <span className="h-14 w-14 shrink-0 overflow-hidden rounded-2xl bg-chat-soft">
                {first?.image_url && (
                  <img
                    src={first.image_url}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-chat-text">
                  {first?.title ?? "Order"}
                  {o.items.length > 1 && (
                    <span className="font-normal text-chat-muted">
                      {" "}
                      + {o.items.length - 1} more
                    </span>
                  )}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <StatusChip status={o.status} side="seller" colors="buyer" />
                  <RefundChip refund={o.refund} side="seller" colors="buyer" />
                  <span className="text-[12.5px] text-chat-muted">
                    {formatOrderTime(o.created_at)}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span className="text-[14.5px] font-semibold tabular-nums text-chat-text">
                  {nairaFromKobo(o.total_kobo)}
                </span>
                <ChevronRight size={18} className="text-chat-faint" />
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

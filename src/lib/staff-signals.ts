// Off-platform signals for the staff Signals tab: message_flags rows (see
// 20261211130000_message_flags.sql) summed per store, plus whether each
// flagged chat still turned into an Oakmonte order. Shared by the server
// handler (api.staff.signals.ts) and the sample-data preview, and pure so the
// counting is tested. No message text anywhere -- there is none to carry.

export type FlagRow = {
  conversation_id: string;
  store_id: string | null;
  sender_id: string;
  sender_role: "seller" | "buyer" | "unknown";
  kind: string;
  blocked: boolean;
  created_at: string;
};

export type OrderRow = { store_id: string; buyer_id: string | null; created_at: string };

export type StoreSignals = {
  storeId: string | null;
  storeName: string;
  storeUsername: string | null;
  flags: number;
  /** Contact details the chat refused (never delivered). */
  blocked: number;
  /** Flagged messages that were delivered: pay outside, contact ask, move off. */
  sent: number;
  bySeller: number;
  byBuyer: number;
  kinds: Record<string, number>;
  /** Chats with at least one flag. */
  chats: number;
  /** Of those, chats where the buyer ordered from this store after the first
   *  flag -- the sale stayed on Oakmonte. The rest went quiet (or went
   *  elsewhere). */
  ordered: number;
  lastAt: string;
};

export type SignalsResponse = {
  days: number;
  since: string;
  total: number;
  stores: StoreSignals[];
};

/** Sums flags per store. `buyerOf` maps a conversation to its buyer (the
 *  member who isn't the store's owner); `orders` are this window's orders
 *  for the flagged stores. */
export function summarise(
  flags: FlagRow[],
  buyerOf: Map<string, string>,
  orders: OrderRow[],
  stores: Map<string, { name: string; username: string | null }>,
): StoreSignals[] {
  const byStore = new Map<string, StoreSignals>();
  const firstFlag = new Map<string, { store: string | null; at: string }>();

  for (const f of flags) {
    const key = f.store_id ?? "none";
    let row = byStore.get(key);
    if (!row) {
      const store = f.store_id ? stores.get(f.store_id) : undefined;
      row = {
        storeId: f.store_id,
        storeName: store?.name ?? (f.store_id ? "Unknown store" : "No store in the chat"),
        storeUsername: store?.username ?? null,
        flags: 0,
        blocked: 0,
        sent: 0,
        bySeller: 0,
        byBuyer: 0,
        kinds: {},
        chats: 0,
        ordered: 0,
        lastAt: f.created_at,
      };
      byStore.set(key, row);
    }
    row.flags += 1;
    if (f.blocked) row.blocked += 1;
    else row.sent += 1;
    if (f.sender_role === "seller") row.bySeller += 1;
    if (f.sender_role === "buyer") row.byBuyer += 1;
    row.kinds[f.kind] = (row.kinds[f.kind] ?? 0) + 1;
    if (f.created_at > row.lastAt) row.lastAt = f.created_at;

    const seen = firstFlag.get(f.conversation_id);
    if (!seen) firstFlag.set(f.conversation_id, { store: f.store_id, at: f.created_at });
    else if (f.created_at < seen.at) seen.at = f.created_at;
  }

  for (const [conversationId, { store, at }] of firstFlag) {
    const row = byStore.get(store ?? "none");
    if (!row) continue;
    row.chats += 1;
    const buyer = buyerOf.get(conversationId);
    if (
      store &&
      buyer &&
      orders.some((o) => o.store_id === store && o.buyer_id === buyer && o.created_at >= at)
    ) {
      row.ordered += 1;
    }
  }

  return [...byStore.values()].sort((a, b) => b.flags - a.flags || (a.lastAt < b.lastAt ? 1 : -1));
}

/** Plain words for a flag kind, for the staff table. */
export const KIND_LABEL: Record<string, string> = {
  pay_outside: "Pay outside",
  contact_ask: "Asked for contact",
  move_off: "Move the chat",
  blocked_phone: "Phone (blocked)",
  blocked_email: "Email (blocked)",
  blocked_link: "Link (blocked)",
  blocked_handle: "Handle (blocked)",
  blocked_app: "WhatsApp etc. (blocked)",
};

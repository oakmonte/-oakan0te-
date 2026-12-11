import { describe, expect, test } from "bun:test";
import { sideOf } from "./chat/flags.server";
import { summarise, type FlagRow } from "./staff-signals";

const flag = (over: Partial<FlagRow>): FlagRow => ({
  conversation_id: "c1",
  store_id: "s1",
  sender_id: "seller",
  sender_role: "seller",
  kind: "pay_outside",
  blocked: false,
  created_at: "2026-12-10T10:00:00Z",
  ...over,
});

describe("staff signals", () => {
  test("sums per store and counts a chat that still ordered", () => {
    const flags = [
      flag({}),
      flag({ kind: "blocked_phone", blocked: true, created_at: "2026-12-10T09:00:00Z" }),
      flag({ conversation_id: "c2", sender_id: "b2", sender_role: "buyer", kind: "contact_ask" }),
    ];
    const buyerOf = new Map([
      ["c1", "b1"],
      ["c2", "b2"],
    ]);
    const orders = [
      { store_id: "s1", buyer_id: "b1", created_at: "2026-12-10T12:00:00Z" },
      // Ordered BEFORE the chat's first flag: doesn't count.
      { store_id: "s1", buyer_id: "b2", created_at: "2026-12-01T12:00:00Z" },
    ];
    const [row] = summarise(
      flags,
      buyerOf,
      orders,
      new Map([["s1", { name: "Kemi", username: "kemi" }]]),
    );
    expect(row.storeName).toBe("Kemi");
    expect(row.flags).toBe(3);
    expect(row.blocked).toBe(1);
    expect(row.sent).toBe(2);
    expect(row.bySeller).toBe(2);
    expect(row.byBuyer).toBe(1);
    expect(row.chats).toBe(2);
    expect(row.ordered).toBe(1);
    expect(row.kinds).toEqual({ pay_outside: 1, blocked_phone: 1, contact_ask: 1 });
  });

  test("which side the sender is on", () => {
    const stores = [{ id: "s1", owner_id: "seller" }];
    expect(sideOf("seller", "buyer", stores)).toEqual({ role: "seller", storeId: "s1" });
    expect(sideOf("buyer", "seller", stores)).toEqual({ role: "buyer", storeId: "s1" });
    expect(sideOf("a", "b", [])).toEqual({ role: "unknown", storeId: null });
  });
});

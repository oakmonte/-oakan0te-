import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { riderConfirm, sellerConfirm } from "./delivery-code.server";
import {
  loadHandChecks,
  loadUnpaidDeliveries,
  markCollected,
  markDelivered,
  payDueDeliveries,
  releaseHeldPayout,
  releaseOverdueOrders,
} from "./delivery-release.server";
import {
  closeDispute,
  loadOpenDisputes,
  loadUnconfirmed,
  refundDispute,
  releaseDispute,
} from "./disputes.server";
import { payOutOrder, retryOwedPayout, sendHeldPayouts } from "./payouts.server";
import { handleBankDispute, handleRefundEvent } from "./paystack-events.server";
import { Route as payoutRoute } from "@/routes/api.store.payout";
import { tellBuyer } from "./notices.server";
import { declineOrder } from "./order-decline.server";
import { settlePaystackPayment } from "./orders.server";
import { remindUnfinishedStores } from "./setup-reminders.server";
import { nudgeUnsentSellers } from "./unsent-orders.server";
import { loadOwedRefunds, refundOrderPayment, settleOwedRefund } from "./refunds.server";

// Who gets paid, and when: the real escrow code against a pretend database
// (enough of Supabase's REST API to run it) and a pretend Paystack. Nothing
// here leaves the machine: any other address throws.

type Row = Record<string, unknown>;
let db: Record<string, Row[]>;
let transfers: Row[];
let refunds: string[];
/** What the pretend Paystack knows about each payment. */
let paystackPayments: Record<string, { status: string; amount: number; domain: string }>;
let refundAnswer: () => Response;
/** Every email the pretend Resend was given. */
let emails: { to: string[]; subject: string; html: string; text: string; id: string | null }[];
let emailAnswer: () => Response;
/** Makes the next matching database write fail, once each. */
let failWrites: { table: string; method: string }[];
/** Runs just before a database request is answered. */
let onRequest: ((table: string, method: string) => void) | null;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const parseIn = (v: string) =>
  v
    .slice(1, -1)
    .split(",")
    .map((x) => x.replace(/^"|"$/g, ""));

function matches(row: Row, column: string, filter: string): boolean {
  if (filter.startsWith("not.")) return !matches(row, column, filter.slice(4));
  const dot = filter.indexOf(".");
  const op = filter.slice(0, dot);
  const want = filter.slice(dot + 1);
  const have = row[column];
  switch (op) {
    case "eq":
      return have != null && String(have) === want;
    case "neq":
      return have != null && String(have) !== want;
    case "gte":
      return have != null && String(have) >= want;
    case "gt":
      return Number(have) > Number(want);
    case "is":
      return want === "null" ? have == null : String(have) === want;
    case "in":
      return parseIn(want).includes(String(have));
    case "like":
      return new RegExp(
        `^${want.replace(/[.+?^${}()|[\]\\*]/g, "\\$&").replace(/%|\\\*/g, "[\\s\\S]*")}$`,
      ).test(String(have ?? ""));
    default:
      throw new Error(`pretend database: no "${op}"`);
  }
}

const NOT_FILTERS = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

function rest(url: URL, init?: RequestInit): Response {
  const method = init?.method ?? "GET";
  const name = url.pathname.split("/rest/v1/")[1];
  if (name.startsWith("rpc/")) return rpc(name.slice(4), JSON.parse(String(init?.body)) as Row);
  onRequest?.(name, method);
  const failing = failWrites.findIndex((f) => f.table === name && f.method === method);
  if (failing >= 0) {
    failWrites.splice(failing, 1);
    return Response.json({ message: "pretend outage", code: "XX000" }, { status: 400 });
  }
  const table = (db[name] ??= []);
  let rows = table.filter((r) =>
    [...url.searchParams].every(([k, v]) => {
      if (NOT_FILTERS.has(k)) return true;
      if (k.startsWith("orders.")) {
        const order = db.orders.find((o) => o.id === r.order_id);
        return !!order && matches(order, k.slice(7), v);
      }
      return matches(r, k, v);
    }),
  );
  const headers = new Headers(init?.headers);
  const wantsRows = headers.get("Prefer")?.includes("return=representation");
  const reply = (out: Row[], status: number) => {
    if (!headers.get("Accept")?.includes("vnd.pgrst.object")) return Response.json(out, { status });
    return out.length === 1
      ? Response.json(out[0], { status })
      : Response.json({ code: "PGRST116", message: "not one row" }, { status: 406 });
  };

  if (method === "HEAD") {
    return new Response(null, { headers: { "Content-Range": `*/${rows.length}` } });
  }
  if (method === "GET") {
    const by = url.searchParams.get("order")?.split(",")[0]?.split(".");
    if (by) {
      rows = [...rows].sort((a, b) => String(a[by[0]]).localeCompare(String(b[by[0]])));
      if (by[1] === "desc") rows.reverse();
    }
    const from = Number(url.searchParams.get("offset") ?? 0);
    rows = rows.slice(from, from + Number(url.searchParams.get("limit") ?? 1000));
    return reply(rows, 200);
  }
  if (method === "POST") {
    const sent = [JSON.parse(String(init?.body)) as Row].flat() as Row[];
    const made = sent.map((r) => ({
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      note: null,
      ...r,
    }));
    if (
      name === "payout_ledger" &&
      made.some((m) => table.some((r) => r.order_id === m.order_id && r.kind === m.kind))
    ) {
      return Response.json({ code: "23505", message: "duplicate key" }, { status: 409 });
    }
    table.push(...made);
    return wantsRows ? reply(made, 201) : new Response(null, { status: 201 });
  }
  if (method === "PATCH") {
    for (const r of rows) Object.assign(r, JSON.parse(String(init?.body)));
    return wantsRows ? reply(rows, 200) : new Response(null, { status: 204 });
  }
  db[name] = table.filter((r) => !rows.includes(r));
  return new Response(null, { status: 204 });
}

function rpc(name: string, args: Row): Response {
  if (name === "rider_note_try") {
    const tries = (db.rider_code_tries ??= []);
    const recent = tries.filter((t) => t.who === args.p_who).length;
    if (recent >= Number(args.p_cap)) return Response.json([]);
    const id = tries.length + 1 + Math.random();
    tries.push({ id, who: args.p_who });
    return Response.json([{ try_id: id, tries_left: Number(args.p_cap) - recent - 1 }]);
  }
  if (name === "rider_forget_try") {
    db.rider_code_tries = db.rider_code_tries.filter((t) => t.id !== args.p_id);
    return Response.json(null);
  }
  if (name === "spend_commission_credit") return Response.json(0);
  return Response.json(null);
}

function paystack(url: URL, init?: RequestInit): Response {
  const ok = (data: unknown) => Response.json({ status: true, message: "ok", data });
  const missing = Response.json({ status: false, message: "not found" }, { status: 404 });
  const last = decodeURIComponent(url.pathname.split("/").pop() ?? "");
  if (url.pathname.startsWith("/transaction/verify/")) {
    const p = paystackPayments[last];
    if (!p) return missing;
    return ok({ ...p, currency: "NGN", reference: last, requested_amount: p.amount });
  }
  if (url.pathname.startsWith("/transfer/verify/")) {
    const t = transfers.find((x) => x.reference === last);
    return t ? ok({ status: "pending" }) : missing;
  }
  if (url.pathname === "/bank") return ok([{ name: "GTBank", code: "058" }]);
  if (url.pathname === "/bank/resolve") return ok({ account_name: "KEMI" });
  if (url.pathname === "/transferrecipient") return ok({ recipient_code: "RCP_1" });
  if (url.pathname === "/transfer") {
    const sent = JSON.parse(String(init?.body)) as Row;
    transfers.push(sent);
    return ok({ status: "pending", transfer_code: "TRF_1" });
  }
  if (url.pathname === "/refund") {
    refunds.push(String((JSON.parse(String(init?.body)) as Row).transaction));
    return refundAnswer();
  }
  throw new Error(`pretend Paystack: ${url.pathname}`);
}

const pretend = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "api.paystack.co") return paystack(url, init);
  if (url.hostname === "api.resend.com") {
    const id = new Headers(init?.headers).get("Idempotency-Key");
    emails.push({ ...JSON.parse(String(init?.body)), id });
    return emailAnswer();
  }
  if (url.pathname.startsWith("/rest/v1/")) return rest(url, init);
  if (url.pathname === "/auth/v1/user") return Response.json({ id: SELLER, aud: "authenticated" });
  throw new Error(`nothing here may reach ${url.hostname}`);
}) as typeof fetch;

const KEYS = [
  "PAYSTACK_SECRET_KEY",
  "MY_SUPABASE_SERVICE_ROLE_KEY",
  "FCM_SERVICE_ACCOUNT",
  "RESEND_API_KEY",
];
const before = { ...process.env };
const realFetch = globalThis.fetch;
const realError = console.error;
const realWarn = console.warn;
beforeAll(() => {
  globalThis.fetch = pretend;
  process.env.PAYSTACK_SECRET_KEY = "sk_live_pretend";
  process.env.MY_SUPABASE_SERVICE_ROLE_KEY ??= "test-key";
  delete process.env.FCM_SERVICE_ACCOUNT;
  // Every refusal below logs; the assertions say what matters.
  console.error = console.warn = () => {};
});
afterAll(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
  console.warn = realWarn;
  for (const k of KEYS) {
    if (before[k] === undefined) delete process.env[k];
    else process.env[k] = before[k];
  }
});

const STORE = "a1000000-0000-4000-8000-000000000000";
const SELLER = "b1000000-0000-4000-8000-000000000000";
const BUYER = "c1000000-0000-4000-8000-000000000000";
const ORDER = "d1000000-0000-4000-8000-000000000000";
const PAY = "e1000000-0000-4000-8000-000000000000";
const REF = `ord-${ORDER}`;
const CODE = "123456";
const PIN = "654321";

beforeEach(() => {
  transfers = [];
  refunds = [];
  emails = [];
  emailAnswer = () => Response.json({ id: "email" });
  delete process.env.RESEND_API_KEY;
  failWrites = [];
  onRequest = null;
  refundAnswer = () => Response.json({ status: true, data: { status: "pending" } });
  paystackPayments = { [REF]: { status: "success", amount: 110_000, domain: "live" } };
  db = {
    stores: [{ id: STORE, owner_id: SELLER, brand_name: "Kemi Wears", store_username: "kemi" }],
    profiles: [
      { id: BUYER, display_name: "Ada", personal_email: "ada@example.com" },
      { id: SELLER, display_name: "Kemi", personal_email: "kemi@example.com" },
    ],
    orders: [],
    order_items: [],
    order_events: [],
    order_payments: [
      {
        id: PAY,
        order_id: ORDER,
        method: "paystack",
        amount_kobo: 110_000,
        reference: REF,
        status: "confirmed",
        confirmed_at: ago(9 * DAY),
        created_at: ago(9 * DAY),
      },
    ],
    payout_ledger: [],
    support_messages: [],
    rider_code_tries: [],
    order_delivery_codes: [
      {
        order_id: ORDER,
        code: CODE,
        pickup_code: PIN,
        rider_key: "k",
        attempts: 0,
        pickup_attempts: 0,
        confirmed_at: null,
        collected_at: null,
        rider_device: null,
      },
    ],
    store_payout_accounts: [
      {
        store_id: STORE,
        bank_name: "GTBank",
        account_number: "0123456789",
        account_name: "KEMI",
        status: "verified",
        created_at: ago(90 * DAY),
        updated_at: ago(90 * DAY),
      },
    ],
  };
});

function order(values: Row = {}): Row {
  const row = {
    id: ORDER,
    store_id: STORE,
    buyer_id: BUYER,
    guest_email: null,
    guest_token: "their-link",
    ship_to: { name: "Ada", phone: "+2348000000000" },
    status: "shipped",
    items_total_kobo: 100_000,
    delivery_fee_kobo: 10_000,
    seller_delivery_kobo: 0,
    total_kobo: 110_000,
    delivery_method: "courier",
    shipbubble_order_id: "SB-1",
    courier_name: "GIG",
    tracking_url: null,
    updated_at: ago(8 * DAY),
    created_at: ago(9 * DAY),
    ...values,
  };
  db.orders.push(row);
  return row;
}
const bySeller = { delivery_method: "flat", shipbubble_order_id: null };
const event = (kind: string, at = ago(0), note: string | null = null) =>
  db.order_events.push({ id: crypto.randomUUID(), order_id: ORDER, kind, note, created_at: at });
const kinds = () => db.order_events.map((e) => e.kind);
const status = () => db.orders[0].status;

describe("1. nobody is paid for a delivery that rests on the seller's word", () => {
  test("a seller typing their own pickup PIN starts no clock", async () => {
    order({ updated_at: ago(8 * DAY) });
    expect(await riderConfirm("collect", PIN, "net", "seller-phone")).toMatchObject({ ok: true });
    expect(kinds()).not.toContain("picked_up");
    // Even one recorded by the old code, long ago.
    event("picked_up", ago(8 * DAY), "Collected by the rider with the seller's PIN");
    expect((await releaseOverdueOrders()).released).toBe(0);
    expect(transfers).toHaveLength(0);
    expect(status()).toBe("shipped");
  });

  test("a real courier's pickup still counts after a PIN was typed", async () => {
    order();
    event("picked_up", ago(8 * DAY), "Collected by the rider with the seller's PIN");
    await markCollected("SB-1");
    expect(db.order_events.at(-1)?.note).toBe("Collected by the courier (SB-1)");
  });

  test('"it\'s on its way" never pays by itself; staff get it after a week', async () => {
    order(bySeller);
    expect((await releaseOverdueOrders()).released).toBe(0);
    expect(transfers).toHaveLength(0);
    expect((await loadUnconfirmed()).map((o) => o.orderId)).toEqual([ORDER]);
  });

  test("nor does a mixed order whose other half the seller carries", async () => {
    order();
    event("picked_up", ago(8 * DAY), "Collected by the courier (SB-1)");
    db.order_items.push({ id: "i", order_id: ORDER, self_delivered: true });
    expect((await releaseOverdueOrders()).released).toBe(0);
    expect(await loadHandChecks()).toHaveLength(1);
  });

  test("the courier's own pickup releases a quiet order, once", async () => {
    order();
    event("picked_up", ago(8 * DAY), "Collected by the courier (SB-1)");
    expect((await releaseOverdueOrders()).released).toBe(1);
    expect((await releaseOverdueOrders()).released).toBe(0);
    expect(transfers.map((t) => t.amount)).toEqual([95_500]);
  });

  test("staff can pay or refund one nobody confirmed, but not a fresh one", async () => {
    order({ ...bySeller, updated_at: ago(2 * DAY) });
    expect(await releaseDispute(ORDER)).toMatchObject({ ok: false, status: 409 });
    db.orders[0].updated_at = ago(8 * DAY);
    expect(await releaseDispute(ORDER)).toMatchObject({ ok: true });
    expect(status()).toBe("delivered");
    expect(transfers).toHaveLength(1);
    expect(await refundDispute(ORDER)).toMatchObject({ ok: false });
    expect(refunds).toHaveLength(0);
  });

  test("the buyer is asked on day 5, in a chat message that isn't staff's reply", async () => {
    order({ ...bySeller, updated_at: ago(5 * DAY + HOUR) });
    expect((await releaseOverdueOrders()).asked).toBe(1);
    expect(db.support_messages[0]).toMatchObject({
      user_id: BUYER,
      sender: "support",
      media_meta: { auto: true },
    });
  });
});

describe("2. only real money is paid out", () => {
  test("a test payment is unknown to the live key: nothing moves", async () => {
    order();
    event("picked_up", ago(8 * DAY), "Collected by the courier (SB-1)");
    paystackPayments = {};
    expect((await releaseOverdueOrders()).released).toBe(0);
    expect(status()).toBe("shipped");
    expect(await markDelivered(ORDER, "code")).toBe(true);
    expect(db.payout_ledger).toHaveLength(0);
    expect(transfers).toHaveLength(0);
  });

  for (const [name, change] of [
    ["no confirmed payment", () => (db.order_payments[0].status = "pending")],
    ["a test-mode answer", () => (paystackPayments[REF].domain = "test")],
    ["a payment the bank reversed", () => (paystackPayments[REF].status = "reversed")],
    ["the wrong amount", () => (paystackPayments[REF].amount = 100)],
    ["less than the order's total", () => (db.orders[0].total_kobo = 999_999)],
  ] as const) {
    test(`${name} pays nothing`, async () => {
      order({ status: "delivered" });
      change();
      expect(await payOutOrder(ORDER)).toMatchObject({ started: false });
      expect(transfers).toHaveLength(0);
    });
  }

  test("a fake extra delivery fee isn't paid out with a real order", async () => {
    order({ ...bySeller, status: "delivered", total_kobo: 210_000, delivery_fee_kobo: 110_000 });
    db.order_payments.push({
      ...db.order_payments[0],
      id: "top",
      amount_kobo: 100_000,
      reference: "dlv-x",
    });
    expect(await payOutOrder(ORDER)).toMatchObject({ started: false });
    paystackPayments["dlv-x"] = { status: "success", amount: 100_000, domain: "live" };
    expect(await payOutOrder(ORDER)).toEqual({ started: true });
  });

  test("a retry from staff asks Paystack too", async () => {
    order({ status: "delivered" });
    db.payout_ledger.push({
      id: "0f8fad5b-d9cb-469f-a165-70867728950e",
      order_id: ORDER,
      store_id: STORE,
      kind: "seller",
      status: "owed",
      amount_kobo: 95_500,
      note: null,
    });
    paystackPayments[REF].status = "reversed";
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(await retryOwedPayout(id)).toMatchObject({ ok: false, status: 409 });
    paystackPayments[REF].status = "success";
    expect(await retryOwedPayout(id)).toMatchObject({ ok: true, outcome: "sent" });
  });
});

describe("3. a report stays open until someone settles it", () => {
  const report = () => event("disputed", ago(HOUR), "It never came");

  test("the courier saying delivered doesn't hide it, and nothing is paid", async () => {
    order();
    report();
    await markDelivered(ORDER, "Delivered by the courier", { pay: false });
    db.orders[0].updated_at = ago(3 * DAY);
    expect(await payDueDeliveries(new Date(Date.now() + 5 * DAY))).toBe(0);
    const [open] = await loadOpenDisputes();
    expect(open.actions).toMatchObject({ release: true, refund: true });
  });

  test("staff can refund a courier order still on its way", async () => {
    order();
    report();
    expect(await refundDispute(ORDER)).toMatchObject({ ok: true, refund: { outcome: "refunded" } });
    expect(status()).toBe("cancelled");
    expect(refunds).toEqual([REF]);
    expect(await loadOpenDisputes()).toHaveLength(0);
    // The courier delivers it anyway: no longer pays anyone.
    expect(await markDelivered(ORDER, "late")).toBe(false);
  });

  test("staff can release one still on its way", async () => {
    order();
    report();
    expect(await releaseDispute(ORDER)).toMatchObject({ ok: true });
    expect(transfers).toHaveLength(1);
    expect(await loadOpenDisputes()).toHaveLength(0);
  });

  test("the courier gave it back: staff can still refund", async () => {
    order({ status: "paid", shipbubble_order_id: null });
    report();
    expect(await releaseDispute(ORDER)).toMatchObject({ ok: false });
    expect(await refundDispute(ORDER)).toMatchObject({ ok: true });
    expect(status()).toBe("declined");
  });

  test("the buyer confirming settles their own report", async () => {
    order();
    report();
    await markDelivered(ORDER, "Confirmed by the buyer");
    expect(transfers).toHaveLength(1);
    expect(await loadOpenDisputes()).toHaveLength(0);
  });

  test("a report landing while the daily job pays stops the payment", async () => {
    order();
    event("picked_up", ago(8 * DAY), "Collected by the courier (SB-1)");
    onRequest = (table, method) => {
      if (table !== "payout_ledger" || method !== "POST") return;
      onRequest = null;
      event("disputed", ago(0), "Wait!");
    };
    await releaseOverdueOrders();
    expect(transfers).toHaveLength(0);
    expect(db.payout_ledger).toHaveLength(0);
    expect(await loadOpenDisputes()).toHaveLength(1);
  });
});

describe("4. a refund that didn't go is never forgotten", () => {
  test("Paystack refusing puts it on the list; trying again clears it", async () => {
    order({ status: "declined" });
    refundAnswer = () => Response.json({ status: false, message: "Low balance" }, { status: 400 });
    expect(await refundOrderPayment(ORDER)).toMatchObject({ outcome: "manual" });
    const [owed] = await loadOwedRefunds();
    expect(owed).toMatchObject({ paymentId: PAY, amountKobo: 110_000, canRetry: true });
    expect(owed.why).toContain("Low balance");
    expect(await settleOwedRefund(PAY, "retry")).toMatchObject({ ok: false });
    refundAnswer = () => Response.json({ status: true, data: { status: "pending" } });
    expect(await settleOwedRefund(PAY, "retry")).toMatchObject({ ok: true });
    expect(await loadOwedRefunds()).toHaveLength(0);
    expect(await settleOwedRefund(PAY, "sent")).toMatchObject({ ok: false, status: 409 });
  });

  test("a refund that fails days later comes back, and only once", async () => {
    order({ status: "cancelled" });
    db.order_payments[0].status = "refunded";
    const failed = { transaction_reference: REF, refund_reference: "RF1", amount: 110_000 };
    await handleRefundEvent("refund.failed", failed);
    expect(await loadOwedRefunds()).toHaveLength(1);
    expect(await settleOwedRefund(PAY, "sent")).toMatchObject({ ok: true });
    await handleRefundEvent("refund.failed", failed);
    expect(await loadOwedRefunds()).toHaveLength(0);
  });

  test("a failed refund of a wrong amount never turns into a paid order", async () => {
    order({ status: "awaiting_payment" });
    db.order_payments[0].status = "refunded";
    await handleRefundEvent("refund.failed", { transaction_reference: REF, amount: 5 });
    expect(db.order_payments[0].status).toBe("failed");
    expect(await loadOwedRefunds()).toHaveLength(1);
  });

  test("a refund sent from Paystack's dashboard is recorded, a part one isn't", async () => {
    order({ status: "delivered" });
    await handleRefundEvent("refund.processed", { transaction_reference: REF, amount: "5000" });
    expect(db.order_payments[0].status).toBe("confirmed");
    await handleRefundEvent("refund.processed", { transaction_reference: REF, amount: "110000" });
    expect(db.order_payments[0].status).toBe("refunded");
    expect(await payOutOrder(ORDER)).toMatchObject({ started: false });
  });

  const dispute = { id: 77, transaction: { reference: REF }, dueAt: "2026-12-25T18:00:00Z" };

  test("a bank dispute freezes the payout, even from the buyer's own code", async () => {
    order(bySeller);
    await handleBankDispute("charge.dispute.create", dispute);
    await handleBankDispute("charge.dispute.remind", dispute);
    expect(kinds().filter((k) => k === "disputed")).toHaveLength(1);
    expect(await sellerConfirm(ORDER, CODE)).toEqual({ ok: true });
    expect(status()).toBe("delivered");
    expect(await releaseHeldPayout(ORDER, "Confirmed by the buyer")).toEqual({ state: "bank" });
    expect(await payDueDeliveries(new Date(Date.now() + 9 * DAY))).toBe(0);
    expect(transfers).toHaveLength(0);
    await handleBankDispute("charge.dispute.resolve", { ...dispute, resolution: "declined" });
    expect(await loadOpenDisputes()).toHaveLength(1);
    expect(await releaseDispute(ORDER)).toMatchObject({ ok: true });
    expect(transfers).toHaveLength(1);
  });

  test("one on an order already paid out is listed, and can be closed", async () => {
    order({ status: "delivered" });
    await payOutOrder(ORDER);
    await handleBankDispute("charge.dispute.create", dispute);
    const [open] = await loadOpenDisputes();
    expect(open.actions).toMatchObject({ release: false, refund: false, close: true });
    expect(await closeDispute(ORDER)).toEqual({ ok: true });
    expect(await loadOpenDisputes()).toHaveLength(0);
  });

  test("a bank dispute that couldn't be saved is asked for again", async () => {
    order();
    failWrites = [{ table: "order_events", method: "POST" }];
    await expect(handleBankDispute("charge.dispute.create", dispute)).rejects.toThrow();
    await handleBankDispute("charge.dispute.create", dispute);
    expect(await loadOpenDisputes()).toHaveLength(1);
  });
});

describe("5. a payout that got lost is found again", () => {
  test("the write fails once: listed, then paid by the daily job, once", async () => {
    order(bySeller);
    failWrites = [{ table: "payout_ledger", method: "POST" }];
    expect(await sellerConfirm(ORDER, CODE)).toEqual({ ok: true });
    expect(transfers).toHaveLength(0);
    expect((await loadUnpaidDeliveries()).map((o) => o.id)).toEqual([ORDER]);
    expect(await payDueDeliveries()).toBe(1);
    expect(await payDueDeliveries()).toBe(0);
    expect(transfers).toHaveLength(1);
    expect(await loadUnpaidDeliveries()).toHaveLength(0);
  });

  test("a courier delivery waits out the buyer's 48 hours first", async () => {
    order();
    await markDelivered(ORDER, "Delivered by the courier", { pay: false });
    expect(await payDueDeliveries()).toBe(0);
    expect(await payDueDeliveries(new Date(Date.now() + 49 * HOUR))).toBe(1);
  });
});

describe("6. a changed bank account waits", () => {
  type Handler = (ctx: { request: Request }) => Promise<Response>;
  const handlers = (
    payoutRoute.options as unknown as { server: { handlers: Record<"GET" | "POST", Handler> } }
  ).server.handlers;
  const call = async (method: "GET" | "POST", body?: Row) => {
    const request = new Request(`https://oakmonte.store/api/store/payout?storeId=${STORE}`, {
      method,
      headers: { Authorization: "Bearer seller" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const res = await handlers[method]({ request });
    return ((await res.json()) as { account: Row }).account;
  };
  const NEW = { bankName: "GTBank", accountNumber: "9999994821" };

  test("saving another account holds payouts and tells the owner, last 4 digits only", async () => {
    expect((await call("GET")).holdUntil).toBeNull();
    const saved = await call("POST", NEW);
    expect(Date.parse(String(saved.holdUntil)) - Date.now()).toBeGreaterThan(47 * HOUR);
    expect(db.support_messages).toHaveLength(1);
    const words = String(db.support_messages[0].body);
    expect(words).toContain("4821");
    expect(words).not.toContain(NEW.accountNumber);
    order({ status: "delivered" });
    await payOutOrder(ORDER);
    expect(transfers).toHaveLength(0);
  });

  test("saving the same one again, or a first one, isn't a change", async () => {
    await call("POST", { bankName: "GTBank", accountNumber: "0123456789" });
    expect((await call("GET")).holdUntil).toBeNull();
    db.store_payout_accounts = [];
    onRequest = (table, method) => {
      // The database's own defaults: both times come from one insert.
      if (table === "store_payout_accounts" && method === "GET" && db[table][0]) {
        db[table][0].updated_at ??= db[table][0].created_at;
      }
    };
    await call("POST", NEW);
    expect((await call("GET")).holdUntil).toBeNull();
    expect(db.support_messages).toHaveLength(0);
  });

  test("going through an unverified account first doesn't dodge the wait", async () => {
    db.store_payout_accounts[0].status = "pending";
    expect((await call("POST", NEW)).holdUntil).not.toBeNull();
  });

  test("the payout is held, says until when, then goes by itself", async () => {
    order({ status: "delivered" });
    db.store_payout_accounts[0].updated_at = ago(HOUR);
    expect(await payOutOrder(ORDER)).toEqual({ started: true });
    expect(transfers).toHaveLength(0);
    expect(String(db.payout_ledger[0].note)).toStartWith("Waiting: the seller changed");
    expect(await retryOwedPayout(String(db.payout_ledger[0].id))).toMatchObject({ ok: false });
    expect(await sendHeldPayouts()).toBe(0);
    db.store_payout_accounts[0].updated_at = ago(49 * HOUR);
    expect(await sendHeldPayouts()).toBe(1);
    expect(transfers).toHaveLength(1);
  });
});

describe("7. one phone's mistakes don't lock out the others", () => {
  test("10 wrong PINs stop that phone, not the next one on its network", async () => {
    order();
    for (let i = 0; i < 10; i++) await riderConfirm("collect", "000000", "mtn", "clumsy");
    expect(await riderConfirm("collect", PIN, "mtn", "clumsy")).toMatchObject({ state: "limited" });
    expect(await riderConfirm("collect", PIN, "mtn", "rider")).toMatchObject({ ok: true });
  });

  test("clearing the cookie doesn't give endless guesses, and known riders still get in", async () => {
    order();
    await riderConfirm("collect", PIN, "mtn", "known-rider");
    for (let i = 0; i < 200; i++) await riderConfirm("collect", "000000", "mtn", `fresh-${i}`);
    expect(await riderConfirm("collect", PIN, "mtn", "fresh")).toMatchObject({ state: "limited" });
    expect(await riderConfirm("collect", PIN, "mtn", "known-rider")).toMatchObject({ ok: true });
  });
});

describe("8. a rider is told it's done only when it's saved", () => {
  const deliver = () => riderConfirm("deliver", CODE, "net", "rider");

  for (const from of ["shipped", "paid"] as const) {
    test(`the write fails on a ${from} order: the same code works again`, async () => {
      order({ ...bySeller, status: from });
      Object.assign(db.order_delivery_codes[0], { rider_device: "rider", collected_at: ago(HOUR) });
      failWrites = [{ table: "orders", method: "PATCH" }];
      expect(await deliver()).toEqual({ ok: false, state: "busy" });
      expect(db.order_delivery_codes[0].confirmed_at).toBeNull();
      expect(transfers).toHaveLength(0);
      expect(await deliver()).toMatchObject({ ok: true });
      expect(status()).toBe("delivered");
      expect(transfers).toHaveLength(1);
    });
  }

  test("two taps at once pay once", async () => {
    order(bySeller);
    Object.assign(db.order_delivery_codes[0], { rider_device: "rider", collected_at: ago(HOUR) });
    await Promise.all([deliver(), deliver()]);
    expect(status()).toBe("delivered");
    expect(transfers).toHaveLength(1);
  });
});

describe("emails", () => {
  beforeEach(() => {
    process.env.RESEND_API_KEY = "pretend";
  });
  const guest = { buyer_id: null, guest_email: "guest@example.com" };
  const to = () => emails.map((e) => e.to[0]).sort();
  const pay = () =>
    settlePaystackPayment({ reference: REF, amountKobo: 110_000, currency: "NGN", domain: "live" });

  test("a guest's payment emails them a receipt and the seller the order, once", async () => {
    order({ ...guest, status: "awaiting_payment" });
    db.order_payments[0].status = "pending";
    db.order_items.push({
      id: "i",
      order_id: ORDER,
      title: "Linen shirt",
      variant_id: null,
      variant_label: "M",
      unit_price_kobo: 50_000,
      quantity: 2,
    });
    expect(await pay()).toBe("settled");
    expect(await pay()).toBe("already");
    expect(to()).toEqual(["guest@example.com", "kemi@example.com"]);
    const receipt = emails.find((e) => e.to[0] === "guest@example.com")!;
    expect(receipt.text).toContain(`https://oakmonte.store/order/${ORDER}?t=their-link`);
    expect(receipt.text).toContain("2 × Linen shirt (M): ₦1,000");
    expect(receipt.text).toContain("Total: ₦1,100");
    // The buyer's private link is the buyer's alone.
    const sale = emails.find((e) => e.to[0] === "kemi@example.com")!;
    expect(sale.html + sale.text).not.toContain("their-link");
    expect(sale.html + sale.text).not.toContain("guest@example.com");
    // Neither is told the delivery code or the pickup PIN.
    for (const e of emails) expect(e.text).not.toMatch(new RegExp(`${CODE}|${PIN}`));
  });

  test("a guest hears it was sent; one who left no email is passed over", async () => {
    order(guest);
    await tellBuyer(ORDER, "sent");
    expect(emails.map((e) => e.subject)).toEqual(["Your order from Kemi Wears is on its way"]);
    expect(db.support_messages).toHaveLength(0);
    db.orders[0].guest_email = null;
    await tellBuyer(ORDER, "sent");
    expect(emails).toHaveLength(1);
  });

  test("a buyer with an account gets the email and the message", async () => {
    order();
    await tellBuyer(ORDER, "booked");
    expect(to()).toEqual(["ada@example.com"]);
    expect(db.support_messages).toHaveLength(1);
  });

  test("declining tells the buyer their money is coming back, once", async () => {
    order({ ...guest, status: "paid", shipbubble_order_id: null });
    const decline = () => declineOrder({ orderId: ORDER, storeId: STORE, reason: "Out" });
    expect(await decline()).toMatchObject({ ok: true });
    expect(await decline()).toMatchObject({ ok: false });
    expect(emails.map((e) => e.subject)).toEqual(["Your order from Kemi Wears was cancelled"]);
  });

  test("so does a refund from staff", async () => {
    order({ ...guest, ...bySeller });
    expect(await refundDispute(ORDER)).toMatchObject({ ok: true });
    expect(emails.map((e) => e.subject)).toEqual([
      "You're being refunded for your order from Kemi Wears",
    ]);
  });

  test("an email service that's down, or not set up, stops nothing", async () => {
    order({ ...guest, status: "awaiting_payment" });
    db.order_payments[0].status = "pending";
    emailAnswer = () => new Response("down", { status: 500 });
    expect(await pay()).toBe("settled");
    expect(status()).toBe("paid");
    emails = [];
    delete process.env.RESEND_API_KEY;
    await tellBuyer(ORDER, "sent");
    expect(emails).toHaveLength(0);
  });

  test("a seller sitting on a paid order is emailed on day 2", async () => {
    order({ status: "paid", shipbubble_order_id: null });
    db.order_payments[0].confirmed_at = ago(2 * DAY + HOUR);
    expect(await nudgeUnsentSellers()).toBe(1);
    expect(to()).toEqual(["kemi@example.com"]);
    expect(emails[0].text).toContain("paid 2 days ago");
  });

  test("an unfinished store is reminded; finished, hidden and older ones aren't", async () => {
    const store = {
      owner_id: SELLER,
      brand_name: "Kemi Wears",
      theme_id: null,
      onboarded_at: null,
      moderation_report_id: null,
    };
    const other = { ...store, owner_id: BUYER };
    db.products = [];
    db.stores = [
      { ...store, id: "new", created_at: ago(DAY + HOUR) },
      // The same owner's other one: one message is enough.
      { ...store, id: "second", created_at: ago(DAY + 2 * HOUR) },
      { ...other, id: "done", created_at: ago(DAY + HOUR), onboarded_at: ago(0) },
      { ...other, id: "hidden", created_at: ago(DAY + HOUR), moderation_report_id: "r" },
      { ...other, id: "old", created_at: ago(30 * DAY) },
      { ...other, id: "today", created_at: ago(HOUR) },
    ];
    expect(await remindUnfinishedStores()).toBe(1);
    expect(emails).toHaveLength(1);
    expect(emails[0].id).toMatch(/^setup-1-(new|second)$/);
    expect(emails[0].subject).toBe("Add the first product to Kemi Wears");
    expect(db.support_messages).toHaveLength(1);
  });
});

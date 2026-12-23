import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { STORE_HEADER } from "./active-store";
import { requireOrderStore, requireOwnStore } from "./server-auth";

// Which store a request may act on. A pretend database answers: Ada owns two stores, Bola one.
const ADA = "11111111-1111-4111-8111-111111111111";
const BOLA = "22222222-2222-4222-8222-222222222222";
const [A1, A2, B1] = ["a1", "a2", "b1"].map((p) => `${p}000000-0000-4000-8000-000000000000`);
const [ORDER_A2, ORDER_B1] = ["c1", "c2"].map((p) => `${p}000000-0000-4000-8000-000000000000`);
const stores = [
  { id: A1, owner_id: ADA },
  { id: A2, owner_id: ADA },
  { id: B1, owner_id: BOLA },
];
const orders = [
  { id: ORDER_A2, store_id: A2 },
  { id: ORDER_B1, store_id: B1 },
];

const json = (body: unknown, status = 200) => Response.json(body, { status });
const pretend = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (url.pathname.endsWith("/auth/v1/user")) {
    return req.headers.get("Authorization") === "Bearer ada"
      ? json({ id: ADA, email: "ada@example.test" })
      : json({ message: "no" }, 401);
  }
  const eq = (k: string) => url.searchParams.get(k)?.replace("eq.", "") ?? null;
  const rows: Record<string, string>[] = url.pathname.endsWith("/orders") ? orders : stores;
  return json(
    rows.filter(
      (r) => (!eq("id") || r.id === eq("id")) && (!eq("owner_id") || r.owner_id === eq("owner_id")),
    ),
  );
}) as typeof fetch;

// Every request is answered here, so nothing reaches a real database whatever
// key this machine has.
const realFetch = globalThis.fetch;
const KEY = "MY_SUPABASE_SERVICE_ROLE_KEY";
const realKey = process.env[KEY];
beforeAll(() => {
  globalThis.fetch = pretend;
  process.env[KEY] ??= "test";
});
afterAll(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env[KEY];
});

const as = (token: string | null, store?: string) =>
  new Request("https://oakmonte.test/api/x", {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(store ? { [STORE_HEADER]: store } : {}),
    },
  });
const outcome = async (r: Awaited<ReturnType<typeof requireOwnStore>>) =>
  r.ok ? r.value.storeId : r.response.status;

describe("requireOwnStore", () => {
  test("the store the app named, or the oldest when it named none", async () => {
    expect(await outcome(await requireOwnStore(as("ada", A2)))).toBe(A2);
    expect(await outcome(await requireOwnStore(as("ada")))).toBe(A1);
  });
  test("someone else's store is refused, not swapped for one of the caller's", async () => {
    expect(await outcome(await requireOwnStore(as("ada", B1)))).toBe(404);
    expect(await outcome(await requireOwnStore(as("ada", "nonsense")))).toBe(404);
  });
  test("signed out", async () => {
    expect(await outcome(await requireOwnStore(as(null, A1)))).toBe(401);
  });
});

describe("requireOrderStore", () => {
  test("the order's own store, whichever one the app is on", async () => {
    expect(await outcome(await requireOrderStore(as("ada", A1), ORDER_A2))).toBe(A2);
  });
  test("someone else's order reads like one that doesn't exist", async () => {
    expect(await outcome(await requireOrderStore(as("ada"), ORDER_B1))).toBe(404);
    expect(await outcome(await requireOrderStore(as("ada"), A1))).toBe(404);
    expect(await outcome(await requireOrderStore(as("ada"), "nonsense"))).toBe(404);
  });
});

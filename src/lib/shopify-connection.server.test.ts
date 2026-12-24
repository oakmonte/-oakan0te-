import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { decryptField, fieldContext } from "./field-encryption.server";
import {
  askShopifyForKeys,
  renewShopifyKey,
  saveShopifyConnection,
} from "./shopify-connection.server";

// Shopify's hour-long keys, against a pretend Shopify and a pretend database.
const STORE = "a1000000-0000-4000-8000-000000000000";
const SHOP = "acme.myshopify.com";

type Row = Record<string, unknown>;
let rows: Row[];
let asked: Record<string, string>[];
/** What the pretend Shopify says, one per call; the last one repeats. */
let answers: (() => Response)[];
let failWrites: boolean;

const pair = (n: number) => () =>
  Response.json({
    access_token: `access-${n}`,
    refresh_token: `refresh-${n}`,
    expires_in: 3600,
    refresh_token_expires_in: 7776000,
    scope: "read_products,read_inventory",
  });
const refusal = (status: number, error: string) => () => Response.json({ error }, { status });

const pretend = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === SHOP) {
    asked.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
    return (answers.length > 1 ? answers.shift()! : answers[0])();
  }
  const method = init?.method ?? "GET";
  const match = rows.filter((r) =>
    [...url.searchParams].every(([k, v]) => !v.startsWith("eq.") || String(r[k]) === v.slice(3)),
  );
  if (method === "GET") return Response.json(match);
  if (failWrites) return Response.json({ message: "pretend outage" }, { status: 400 });
  const sent = JSON.parse(String(init?.body)) as Row;
  if (method === "POST") {
    const existing = rows.find((r) => r.store_id === sent.store_id);
    if (existing) Object.assign(existing, sent);
    else rows.push(sent);
    return new Response(null, { status: 201 });
  }
  for (const r of match) Object.assign(r, sent);
  return new Response(null, { status: 204 });
}) as typeof fetch;

const ENV = {
  SHOPIFY_API_KEY: "app",
  SHOPIFY_API_SECRET: "secret",
  DATA_ENCRYPTION_KEY: btoa("0123456789abcdef0123456789abcdef"),
};
const before = { ...process.env };
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = pretend;
  Object.assign(process.env, ENV);
  process.env.MY_SUPABASE_SERVICE_ROLE_KEY ??= "test-key";
});
afterAll(() => {
  globalThis.fetch = realFetch;
  for (const k of [...Object.keys(ENV), "MY_SUPABASE_SERVICE_ROLE_KEY"]) {
    if (before[k] === undefined) delete process.env[k];
    else process.env[k] = before[k];
  }
});

const saved = async () => ({
  access: await decryptField(
    String(rows[0].shopify_access_token),
    fieldContext.shopifyAccessToken(STORE),
  ),
  refresh: await decryptField(
    String(rows[0].shopify_refresh_token),
    fieldContext.shopifyRefreshToken(STORE),
  ),
});

beforeEach(async () => {
  rows = [];
  asked = [];
  failWrites = false;
  answers = [pair(1)];
  const keys = await askShopifyForKeys(SHOP, { code: "consent" });
  if (!keys.ok) throw new Error("setup");
  await saveShopifyConnection(STORE, SHOP, keys);
});

test("connecting asks for keys that expire, and saves both encrypted", async () => {
  expect(asked).toEqual([
    { client_id: "app", client_secret: "secret", code: "consent", expiring: "1" },
  ]);
  expect(String(rows[0].shopify_access_token)).toStartWith("enc:v1:");
  expect(String(rows[0].shopify_refresh_token)).toStartWith("enc:v1:");
  expect(await saved()).toEqual({ access: "access-1", refresh: "refresh-1" });
  expect(rows[0]).toMatchObject({
    shopify_shop_domain: SHOP,
    shopify_connected_at: expect.any(String),
  });
});

test("each renewal uses the newest refresh token and replaces both", async () => {
  answers = [pair(2), pair(3)];
  expect(await renewShopifyKey(STORE)).toBe("ready");
  expect(await saved()).toEqual({ access: "access-2", refresh: "refresh-2" });
  expect(await renewShopifyKey(STORE)).toBe("ready");
  expect(asked.slice(1).map((a) => [a.grant_type, a.refresh_token])).toEqual([
    ["refresh_token", "refresh-1"],
    ["refresh_token", "refresh-2"],
  ]);
  expect(await saved()).toEqual({ access: "access-3", refresh: "refresh-3" });
});

test("an ended connection is forgotten, so the seller can connect again", async () => {
  answers = [refusal(401, "invalid_grant")];
  expect(await renewShopifyKey(STORE)).toBe("reconnect");
  expect(rows[0]).toMatchObject({
    shopify_access_token: null,
    shopify_refresh_token: null,
    shopify_connected_at: null,
  });
  expect(await renewShopifyKey(STORE)).toBe("reconnect");
});

test("a refusal that isn't about this store doesn't disconnect it", async () => {
  answers = [refusal(401, "invalid_client")];
  expect(await renewShopifyKey(STORE)).toBe("reconnect");
  expect(await saved()).toEqual({ access: "access-1", refresh: "refresh-1" });
});

test("a hiccup is tried once more; a longer outage loses nothing", async () => {
  answers = [refusal(503, "busy"), pair(2)];
  expect(await renewShopifyKey(STORE)).toBe("ready");
  answers = [
    () => {
      throw new Error("offline");
    },
  ];
  expect(await renewShopifyKey(STORE)).toBe("unavailable");
  expect(await saved()).toEqual({ access: "access-2", refresh: "refresh-2" });
});

test("a renewal that can't be saved isn't called ready", async () => {
  answers = [pair(2)];
  failWrites = true;
  expect(await renewShopifyKey(STORE)).toBe("unavailable");
});

test("a reconnect that finishes during a renewal wins", async () => {
  answers = [
    () => {
      rows[0].shopify_refresh_token = "newer";
      return pair(2)();
    },
  ];
  expect(await renewShopifyKey(STORE)).toBe("ready");
  expect(rows[0].shopify_refresh_token).toBe("newer");
});

test("a connection from before keys expired is left as it is", async () => {
  rows[0].shopify_refresh_token = null;
  expect(await renewShopifyKey(STORE)).toBe("ready");
  expect(asked).toHaveLength(1);
});

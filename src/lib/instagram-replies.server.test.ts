import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { answerComments, saveReplySettings, verifyMetaSignature } from "./instagram-replies.server";
import type { IncomingComment } from "./instagram-replies";

// The whole answer to a comment, against a pretend database and a pretend
// Instagram. Nothing here reaches a real one, whatever keys this machine has.
const STORE = "a1000000-0000-4000-8000-000000000000";
const LIVE = "b1000000-0000-4000-8000-000000000000";
const DRAFT = "b2000000-0000-4000-8000-000000000000";
const ACCOUNT = "17841400000000001";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let sent: { url: string; auth: string | null; body: Row }[];
let subscribed: string[];
let instagram: () => Response;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const pretend = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (url.hostname === "graph.facebook.com") {
    if (url.pathname.endsWith("/subscribed_apps")) {
      subscribed.push(req.method);
      return instagram();
    }
    sent.push({
      url: url.pathname,
      auth: req.headers.get("Authorization"),
      body: (await req.json()) as Row,
    });
    return instagram();
  }
  const name = url.pathname.split("/").pop()!;
  const rows = (tables[name] ??= []);
  const matches = (r: Row) =>
    [...url.searchParams].every(([k, v]) => {
      if (v.startsWith("eq.")) return String(r[k]) === v.slice(3);
      if (v.startsWith("lt.")) return String(r[k]) < v.slice(3);
      return true;
    });
  if (req.method === "POST") {
    const row = (await req.json()) as Row;
    if (name === "instagram_auto_replies") {
      const taken = rows.some(
        (r) =>
          r.store_id !== row.store_id &&
          r.enabled &&
          row.enabled &&
          r.instagram_user_id === row.instagram_user_id,
      );
      if (taken) return json({ code: "23505", message: "taken" }, 409);
      const old = rows.find((r) => r.store_id === row.store_id);
      if (old) Object.assign(old, row);
      else rows.push(row);
      return new Response(null, { status: 201 });
    }
    const clash = rows.some(
      (r) =>
        r.comment_id === row.comment_id ||
        (r.person_key === row.person_key && r.status !== "failed"),
    );
    if (clash) return json({ code: "23505", message: "duplicate" }, 409);
    rows.push({ status: "sending", created_at: new Date().toISOString(), ...row });
    return new Response(null, { status: 201 });
  }
  const hit = rows.filter(matches);
  if (req.method === "PATCH") {
    const change = (await req.json()) as Row;
    hit.forEach((r) => Object.assign(r, change));
    return json(hit);
  }
  if (req.method === "DELETE") {
    tables[name] = rows.filter((r) => !matches(r));
    return new Response(null, { status: 204 });
  }
  return json(hit);
}) as typeof fetch;

const realFetch = globalThis.fetch;
const realKey = process.env.MY_SUPABASE_SERVICE_ROLE_KEY;
const realError = console.error;
beforeAll(() => {
  globalThis.fetch = pretend;
  process.env.MY_SUPABASE_SERVICE_ROLE_KEY ??= "test-key";
  console.error = () => {};
});
afterAll(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.MY_SUPABASE_SERVICE_ROLE_KEY;
  console.error = realError;
});

const product = (id: string, status: string) => ({
  id,
  store_id: STORE,
  status,
  title: "Palm slides",
  product_variants: [{ price: 12500, main_image_url: null }],
});
beforeEach(() => {
  sent = [];
  subscribed = [];
  instagram = () => json({ message_id: "m" });
  tables = {
    stores: [{ id: STORE, brand_name: "Jade", store_username: "jade", custom_domain: "jade.test" }],
    products: [product(LIVE, "active"), product(DRAFT, "draft")],
    store_credentials: [
      { store_id: STORE, instagram_user_id: ACCOUNT, instagram_access_token: "token" },
    ],
    instagram_auto_replies: [
      {
        store_id: STORE,
        instagram_user_id: ACCOUNT,
        enabled: true,
        keywords: ["price"],
        opening: "Hi!",
        problem: null,
      },
    ],
    instagram_post_products: [
      { store_id: STORE, media_id: "77", product_id: LIVE },
      { store_id: STORE, media_id: "77", product_id: DRAFT },
    ],
    instagram_reply_log: [],
  };
});

const comment = (over: Partial<IncomingComment> = {}): IncomingComment => ({
  accountId: ACCOUNT,
  commentId: "99",
  mediaId: "77",
  personId: "55",
  text: "Price?",
  ...over,
});

test("a comment asking the price gets the live product, privately, once", async () => {
  expect(await answerComments([comment()])).toBe(true);
  expect(sent).toHaveLength(1);
  expect(sent[0].url).toEndWith(`/${ACCOUNT}/messages`);
  expect(sent[0].auth).toBe("Bearer token");
  expect(sent[0].body).toEqual({
    recipient: { comment_id: "99" },
    message: { text: "Hi!\n\nPalm slides · ₦12,500\nhttps://jade.test/p/b1000000" },
  });
  expect(tables.instagram_reply_log[0]).toMatchObject({ status: "sent" });

  // Delivered again, and the same person asking again under the same post.
  await answerComments([comment(), comment({ commentId: "100" })]);
  expect(sent).toHaveLength(1);
  // Someone else gets their own.
  await answerComments([comment({ commentId: "101", personId: "56" })]);
  expect(sent).toHaveLength(2);
});

test("neither the comment nor who wrote it is kept", async () => {
  await answerComments([comment({ personId: "5555555555", text: "price of this gown" })]);
  const kept = JSON.stringify(tables.instagram_reply_log);
  expect(kept).not.toContain("5555555555");
  expect(kept).not.toContain("gown");
});

test("a post with nothing picked sends the store", async () => {
  await answerComments([comment({ mediaId: "78" })]);
  expect(sent[0].body.message).toEqual({ text: "Hi!\n\nJade\nhttps://jade.test" });
});

test("silence when it isn't a question, replies are off, or the account has changed", async () => {
  await answerComments([comment({ text: "So beautiful" })]);
  await answerComments([comment({ accountId: "1" })]);
  tables.store_credentials[0].instagram_user_id = "17841400000000002";
  await answerComments([comment()]);
  tables.store_credentials[0].instagram_user_id = ACCOUNT;
  tables.instagram_auto_replies[0].enabled = false;
  await answerComments([comment()]);
  expect(sent).toHaveLength(0);
});

test("a passing problem is tried again; the rest of the delivery isn't repeated", async () => {
  instagram = () => (sent.length === 1 ? json({ message_id: "m" }) : json({}, 503));
  const both = [comment(), comment({ commentId: "100", personId: "56" })];
  expect(await answerComments(both)).toBe(false);
  instagram = () => json({ message_id: "m" });
  expect(await answerComments(both)).toBe(true);
  expect(sent.map((s) => (s.body.recipient as Row).comment_id)).toEqual(["99", "100", "100"]);
});

test("a dead connection tells the seller, and isn't retried", async () => {
  instagram = () => json({ error: { code: 190 } }, 400);
  expect(await answerComments([comment()])).toBe(true);
  expect(tables.instagram_auto_replies[0].problem).toBe("reconnect");
  expect(tables.instagram_reply_log[0]).toMatchObject({ status: "failed" });
});

test("a send that died half way is picked up later, not at once", async () => {
  await answerComments([comment()]);
  Object.assign(tables.instagram_reply_log[0], { status: "sending" });
  await answerComments([comment()]);
  expect(sent).toHaveLength(1);
  tables.instagram_reply_log[0].created_at = new Date(Date.now() - 5 * 60_000).toISOString();
  await answerComments([comment()]);
  expect(sent).toHaveLength(2);
});

const next = { enabled: true, keywords: ["price"], opening: "Hello" };

test("turning on asks Instagram for comments, and stays off if it refuses", async () => {
  tables.instagram_auto_replies = [];
  instagram = () => json({ error: { code: 200 } }, 403);
  expect(await saveReplySettings(STORE, next)).toBe("refused");
  expect(tables.instagram_auto_replies[0].enabled).toBe(false);
  instagram = () => json({ success: true });
  expect(await saveReplySettings(STORE, next)).toBe("saved");
  expect(tables.instagram_auto_replies[0].enabled).toBe(true);
  // New wording doesn't touch the subscription; turning off ends it.
  subscribed = [];
  await saveReplySettings(STORE, { ...next, opening: "Hey" });
  expect(subscribed).toEqual([]);
  await saveReplySettings(STORE, { ...next, enabled: false });
  expect(subscribed).toEqual(["DELETE"]);
});

test("one Instagram account answers for one store", async () => {
  tables.instagram_auto_replies = [
    { store_id: "other", instagram_user_id: ACCOUNT, enabled: true },
  ];
  expect(await saveReplySettings(STORE, next)).toBe("in-use");
  tables.store_credentials = [];
  expect(await saveReplySettings(STORE, next)).toBe("not-connected");
});

test("only Meta's own signature is believed", () => {
  const body = '{"object":"instagram"}';
  const good = `sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`;
  expect(verifyMetaSignature(body, good, "secret")).toBe(true);
  expect(verifyMetaSignature(`${body} `, good, "secret")).toBe(false);
  expect(verifyMetaSignature(body, good, "")).toBe(false);
  expect(verifyMetaSignature(body, null, "secret")).toBe(false);
});

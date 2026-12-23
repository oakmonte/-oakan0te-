// Instagram auto-replies, the half that talks to Meta and the database. The
// rules (what counts as asking, what the message says) are in
// instagram-replies.ts.
//
// A comment arrives at /api/instagram/webhook, signed by Meta. If the account
// belongs to a store with replies on and the comment asks about a product, the
// commenter gets one private message with the links. Instagram allows exactly
// one per comment, within 7 days; that single message is also the only thing a
// business may send someone who hasn't written to it.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchLinkedProduct } from "@/components/store-themes/storefront-catalog";
import { decryptField, fieldContext } from "./field-encryption.server";
import { GRAPH_BASE } from "./instagram-graph";
import {
  asksAboutProduct,
  DEFAULT_KEYWORDS,
  DEFAULT_OPENING,
  MAX_POST_PRODUCTS,
  replyText,
  sendProblem,
  type IncomingComment,
  type InstagramPost,
  type ReplyProduct,
  type ReplySettings,
} from "./instagram-replies";
import { createMyAnonClient } from "./integrations/my-supabase/client";
import { supabaseAdmin } from "./integrations/my-supabase/client.server";
import { shortProductUrl } from "./product-link";
import { storefrontUrl } from "./store-host";

// The three tables of 20261223200000_instagram_auto_replies.sql aren't in the
// generated types until it's applied and they're regenerated; then this can be
// supabaseAdmin itself.
const db = supabaseAdmin as unknown as SupabaseClient;

/** Meta signs the raw body with HMAC-SHA256 keyed by the app secret, in
 *  X-Hub-Signature-256 as "sha256=<hex>". Compared in constant time. */
export function verifyMetaSignature(raw: string, header: string | null, secret: string): boolean {
  if (!header || !secret) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(header, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---- Meta -------------------------------------------------------------------

type GraphError = { code?: number; error_subcode?: number; is_transient?: boolean };
type GraphResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status: number; error: GraphError | null };

/** One Graph call. The token goes in a header, so it's never in a logged URL.
 *  A call that never got an answer counts as a 503. */
async function graph(
  token: string,
  path: string,
  init: { method?: string; json?: unknown } = {},
): Promise<GraphResult> {
  try {
    const res = await fetch(`${GRAPH_BASE}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.json ? { "Content-Type": "application/json" } : {}),
      },
      body: init.json ? JSON.stringify(init.json) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok) return { ok: true, body };
    return { ok: false, status: res.status, error: (body.error as GraphError) ?? null };
  } catch {
    return { ok: false, status: 503, error: null };
  }
}

type Connection = { accountId: string; token: string };

async function connectionFor(storeId: string): Promise<Connection | null> {
  const { data, error } = await supabaseAdmin
    .from("store_credentials")
    .select("instagram_user_id, instagram_access_token")
    .eq("store_id", storeId)
    .maybeSingle();
  if (error) throw new Error(`instagram connection: ${error.message}`);
  if (!data?.instagram_user_id || !data.instagram_access_token) return null;
  return {
    accountId: data.instagram_user_id,
    token: await decryptField(
      data.instagram_access_token,
      fieldContext.instagramAccessToken(storeId),
    ),
  };
}

/** Starts or stops Meta sending us this account's comments. */
const subscribe = ({ accountId, token }: Connection, on: boolean) =>
  graph(token, `/${accountId}/subscribed_apps${on ? "?subscribed_fields=comments" : ""}`, {
    method: on ? "POST" : "DELETE",
  });

// ---- The seller's page ------------------------------------------------------

type SettingsRow = {
  store_id: string;
  instagram_user_id: string;
  enabled: boolean;
  keywords: string[];
  opening: string;
  problem: string | null;
};
const SETTINGS = "store_id, instagram_user_id, enabled, keywords, opening, problem";

async function settingsRow(storeId: string): Promise<SettingsRow | null> {
  const { data, error } = await db
    .from("instagram_auto_replies")
    .select(SETTINGS)
    .eq("store_id", storeId)
    .maybeSingle();
  if (error) throw new Error(`instagram settings: ${error.message}`);
  return data as SettingsRow | null;
}

export async function replySettings(storeId: string): Promise<ReplySettings> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const [creds, row, log] = await Promise.all([
    supabaseAdmin
      .from("store_credentials")
      .select("instagram_user_id")
      .eq("store_id", storeId)
      .maybeSingle(),
    settingsRow(storeId),
    db
      .from("instagram_reply_log")
      .select("comment_id", { count: "exact", head: true })
      .eq("store_id", storeId)
      .eq("status", "sent")
      .gte("created_at", since),
  ]);
  if (creds.error) throw new Error(`instagram connection: ${creds.error.message}`);
  const accountId = creds.data?.instagram_user_id ?? null;
  return {
    connected: !!accountId,
    // Connected to another account since: off until it's turned on for that one.
    enabled: !!row?.enabled && row.instagram_user_id === accountId,
    needsReconnect: !!accountId && row?.problem === "reconnect",
    keywords: row?.keywords ?? DEFAULT_KEYWORDS,
    opening: row?.opening || DEFAULT_OPENING,
    sent: log.count ?? 0,
  };
}

export type SaveResult = "saved" | "not-connected" | "in-use" | "refused";

export async function saveReplySettings(
  storeId: string,
  next: { enabled: boolean; keywords: string[]; opening: string },
): Promise<SaveResult> {
  const [connection, before] = await Promise.all([connectionFor(storeId), settingsRow(storeId)]);
  if (!connection) return "not-connected";
  const wasOn = !!before?.enabled && before.instagram_user_id === connection.accountId;
  const save = async (enabled: boolean) => {
    const { error } = await db.from("instagram_auto_replies").upsert(
      {
        store_id: storeId,
        instagram_user_id: connection.accountId,
        enabled,
        keywords: next.keywords,
        opening: next.opening,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "store_id" },
    );
    if (error?.code === "23505") return false;
    if (error) throw new Error(`instagram settings save: ${error.message}`);
    return true;
  };

  // Saved first: one Instagram account answers for one store, and only the
  // database can say so for certain.
  if (!(await save(next.enabled))) return "in-use";
  // Meta only needs telling when the switch moves: new wording mustn't turn
  // replies off because Instagram was slow for a moment.
  if (wasOn === next.enabled) return "saved";
  const answer = await subscribe(connection, next.enabled);
  if (next.enabled && !answer.ok) {
    console.error("instagram subscribe failed", answer.status, answer.error);
    // On, with no comments arriving, would be a switch that lies.
    await save(false);
    return "refused";
  }
  return "saved";
}

/** After the seller connects again: the old refusal no longer stands, and the
 *  new connection is told about comments. */
export async function repliesReconnected(storeId: string): Promise<void> {
  try {
    const { error } = await db
      .from("instagram_auto_replies")
      .update({ problem: null })
      .eq("store_id", storeId);
    if (error) throw new Error(error.message);
    const [row, connection] = await Promise.all([settingsRow(storeId), connectionFor(storeId)]);
    if (connection && row?.enabled && row.instagram_user_id === connection.accountId) {
      await subscribe(connection, true);
    }
  } catch (err) {
    // The connection itself is saved; the page shows whether replies are on.
    console.error("instagram reconnect:", err);
  }
}

async function productsByPost(storeId: string, mediaIds: string[]) {
  const byPost = new Map<string, ReplyProduct[]>();
  if (mediaIds.length === 0) return byPost;
  const { data, error } = await db
    .from("instagram_post_products")
    .select("media_id, position, products(id, title, product_variants(price, main_image_url))")
    .eq("store_id", storeId)
    .in("media_id", mediaIds)
    .order("position");
  if (error) throw new Error(`instagram post products: ${error.message}`);
  type Row = {
    media_id: string;
    products: {
      id: string;
      title: string | null;
      product_variants: { price: number | null; main_image_url: string | null }[];
    } | null;
  };
  for (const { media_id, products: p } of data as unknown as Row[]) {
    if (!p) continue;
    const list = byPost.get(media_id) ?? [];
    list.push({
      id: p.id,
      title: p.title ?? "Untitled",
      price: p.product_variants[0]?.price ?? null,
      image: p.product_variants[0]?.main_image_url ?? null,
    });
    byPost.set(media_id, list);
  }
  return byPost;
}

/** The account's posts, newest first, with the products each one answers with. */
export async function instagramPosts(
  storeId: string,
  after: string | null,
): Promise<{ username: string | null; posts: InstagramPost[]; next: string | null } | null> {
  const connection = await connectionFor(storeId);
  if (!connection) return null;
  const { accountId, token } = connection;
  const query = new URLSearchParams({
    fields: "id,caption,media_type,media_url,thumbnail_url",
    limit: "24",
    ...(after ? { after } : {}),
  });
  const [media, account] = await Promise.all([
    graph(token, `/${accountId}/media?${query}`),
    after ? null : graph(token, `/${accountId}?fields=username`),
  ]);
  if (!media.ok) {
    if (sendProblem(media.status, media.error) === "reconnect") await markReconnect(storeId);
    throw new Error(`instagram posts: ${media.status} ${media.error?.code ?? ""}`);
  }
  type Media = {
    id: string;
    caption?: string;
    media_type?: string;
    media_url?: string;
    thumbnail_url?: string;
  };
  const rows = (media.body.data as Media[] | undefined) ?? [];
  const paging = media.body.paging as { next?: string; cursors?: { after?: string } } | undefined;
  const linked = await productsByPost(
    storeId,
    rows.map((m) => m.id),
  );
  return {
    username: account?.ok ? ((account.body.username as string | undefined) ?? null) : null,
    posts: rows.map((m) => ({
      id: m.id,
      caption: (m.caption ?? "").slice(0, 120),
      image: (m.media_type === "VIDEO" ? m.thumbnail_url : m.media_url) ?? null,
      products: linked.get(m.id) ?? [],
    })),
    next: paging?.next ? (paging.cursors?.after ?? null) : null,
  };
}

/** Sets the products a post answers with. False when one isn't this store's. */
export async function setPostProducts(
  storeId: string,
  mediaId: string,
  productIds: string[],
): Promise<boolean> {
  const ids = [...new Set(productIds)].slice(0, MAX_POST_PRODUCTS);
  if (ids.length > 0) {
    const { data, error } = await supabaseAdmin
      .from("products")
      .select("id")
      .eq("store_id", storeId)
      .in("id", ids);
    if (error) throw new Error(`instagram post products: ${error.message}`);
    if ((data ?? []).length !== ids.length) return false;
    const { error: saveError } = await db.from("instagram_post_products").upsert(
      ids.map((product_id, position) => ({
        store_id: storeId,
        media_id: mediaId,
        product_id,
        position,
      })),
      { onConflict: "store_id,media_id,product_id" },
    );
    if (saveError) throw new Error(`instagram post products: ${saveError.message}`);
  }
  let gone = db
    .from("instagram_post_products")
    .delete()
    .eq("store_id", storeId)
    .eq("media_id", mediaId);
  if (ids.length > 0) gone = gone.not("product_id", "in", `(${ids.join(",")})`);
  const { error } = await gone;
  if (error) throw new Error(`instagram post products: ${error.message}`);
  return true;
}

// ---- Answering --------------------------------------------------------------

async function markReconnect(storeId: string): Promise<void> {
  const { error } = await db
    .from("instagram_auto_replies")
    .update({ problem: "reconnect" })
    .eq("store_id", storeId);
  if (error) console.error("instagram problem not saved:", error.message);
}

/** A send that never finished is taken over after this long. Safe to repeat:
 *  Instagram refuses a second private reply to the same comment. */
const STALE_MS = 2 * 60 * 1000;

/** Takes a comment to answer; false when it's already been answered, or this
 *  person already has a reply about this post. */
async function claim(storeId: string, comment: IncomingComment): Promise<boolean> {
  const person_key = createHash("sha256")
    .update(`${storeId}:${comment.mediaId}:${comment.personId}`)
    .digest("hex");
  const { error } = await db
    .from("instagram_reply_log")
    .insert({ comment_id: comment.commentId, store_id: storeId, person_key });
  if (!error) return true;
  if (error.code !== "23505") throw new Error(`instagram claim: ${error.message}`);
  const { data, error: staleError } = await db
    .from("instagram_reply_log")
    .update({ created_at: new Date().toISOString() })
    .eq("comment_id", comment.commentId)
    .eq("status", "sending")
    .lt("created_at", new Date(Date.now() - STALE_MS).toISOString())
    .select("comment_id");
  if (staleError) throw new Error(`instagram claim: ${staleError.message}`);
  return (data ?? []).length > 0;
}

/** What to say about a post: its live products, or the store when it has none. */
async function messageFor(row: SettingsRow, mediaId: string): Promise<string | null> {
  const anon = createMyAnonClient();
  const [store, links] = await Promise.all([
    anon
      .from("stores")
      .select("brand_name, store_username, custom_domain")
      .eq("id", row.store_id)
      .maybeSingle(),
    db
      .from("instagram_post_products")
      .select("product_id")
      .eq("store_id", row.store_id)
      .eq("media_id", mediaId)
      .order("position"),
  ]);
  if (store.error || links.error) {
    throw new Error(`instagram message: ${(store.error ?? links.error)?.message}`);
  }
  if (!store.data) return null;
  const { brand_name, store_username, custom_domain } = store.data;
  const storeUrl = storefrontUrl(store_username, undefined, custom_domain);
  // Read as a shopper would, so a draft stays out.
  const products = await Promise.all(
    ((links.data ?? []) as { product_id: string }[]).map((l) =>
      fetchLinkedProduct(row.store_id, l.product_id, anon),
    ),
  );
  return replyText({
    opening: row.opening,
    storeName: brand_name || store_username,
    storeUrl,
    products: products
      .filter((p) => p !== null)
      .map(({ tile }) => ({
        title: tile.title,
        price: tile.price ?? null,
        url: shortProductUrl(storeUrl, tile.id, "p"),
      })),
  });
}

/** One comment. False: a passing problem, and Meta should deliver it again. */
async function answer(row: SettingsRow, comment: IncomingComment): Promise<boolean> {
  const connection = await connectionFor(row.store_id);
  // Since connected to another account: these comments aren't this store's.
  if (!connection || connection.accountId !== comment.accountId) return true;
  if (!(await claim(row.store_id, comment))) return true;

  const finish = async (status: "sent" | "failed", reason: string | null) => {
    const { error } = await db
      .from("instagram_reply_log")
      .update({ status, reason })
      .eq("comment_id", comment.commentId);
    if (error) console.error("instagram reply not recorded:", error.message);
  };
  const letGo = () =>
    db
      .from("instagram_reply_log")
      .delete()
      .eq("comment_id", comment.commentId)
      .eq("status", "sending");

  let text: string | null;
  try {
    text = await messageFor(row, comment.mediaId);
  } catch (err) {
    await letGo();
    throw err;
  }
  if (!text) {
    await finish("failed", "no-store");
    return true;
  }
  const sent = await graph(connection.token, `/${connection.accountId}/messages`, {
    method: "POST",
    json: { recipient: { comment_id: comment.commentId }, message: { text } },
  });
  if (sent.ok) {
    await finish("sent", null);
    return true;
  }
  const problem = sendProblem(sent.status, sent.error);
  console.error("instagram reply refused", problem, sent.status, sent.error?.code);
  if (problem === "retry") {
    await letGo();
    return false;
  }
  if (problem === "reconnect") await markReconnect(row.store_id);
  await finish("failed", `${sent.status}:${sent.error?.code ?? ""}`);
  return true;
}

/** Meta wants a prompt answer, and one delivery can carry many comments. */
const BUDGET_MS = 20_000;

/** Answers a delivery's comments. False when any should be delivered again;
 *  the ones already answered are remembered, so a repeat only does the rest. */
export async function answerComments(comments: IncomingComment[]): Promise<boolean> {
  const started = Date.now();
  const rows = new Map<string, SettingsRow | null>();
  let all = true;
  for (const comment of comments) {
    if (Date.now() - started > BUDGET_MS) return false;
    try {
      if (!rows.has(comment.accountId)) {
        const { data, error } = await db
          .from("instagram_auto_replies")
          .select(SETTINGS)
          .eq("instagram_user_id", comment.accountId)
          .eq("enabled", true)
          .maybeSingle();
        if (error) throw new Error(`instagram settings: ${error.message}`);
        rows.set(comment.accountId, data as SettingsRow | null);
      }
      const row = rows.get(comment.accountId);
      if (!row || !asksAboutProduct(comment.text, row.keywords)) continue;
      if (!(await answer(row, comment))) all = false;
    } catch (err) {
      console.error("instagram comment:", err);
      all = false;
    }
  }
  return all;
}

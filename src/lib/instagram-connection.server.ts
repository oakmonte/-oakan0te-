// A store's connection to Instagram: its token, calls to Meta with it, and
// noticing when Instagram stops accepting it. Used by the auto-replies
// (instagram-replies.server.ts) and the feed (instagram-feed.server.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptField, fieldContext } from "./field-encryption.server";
import { GRAPH_BASE } from "./instagram-graph";
import { supabaseAdmin } from "./integrations/my-supabase/client.server";

// The three tables of 20261223200000_instagram_auto_replies.sql aren't in the
// generated types until it's applied and they're regenerated; then this can be
// supabaseAdmin itself.
export const db = supabaseAdmin as unknown as SupabaseClient;

type GraphError = { code?: number; error_subcode?: number; is_transient?: boolean };
type GraphResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status: number; error: GraphError | null };

/** One Graph call. The token goes in a header, so it's never in a logged URL.
 *  A call that never got an answer counts as a 503. */
export async function graph(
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

export type Connection = { accountId: string; token: string };

export async function connectionFor(storeId: string): Promise<Connection | null> {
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

/** Remembers that the seller has to connect again; the page says so. */
export async function markReconnect(storeId: string): Promise<void> {
  const { error } = await db
    .from("instagram_auto_replies")
    .update({ problem: "reconnect" })
    .eq("store_id", storeId);
  if (error) console.error("instagram problem not saved:", error.message);
}

// A store's connection to Shopify: getting its keys, saving them encrypted, and
// renewing them. Shopify's access key lasts an hour and comes with a refresh
// token (90 days) that buys the next pair. The import worker only ever reads
// shopify_access_token, so api.import.start renews it right before each import.

import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptField, encryptField, fieldContext } from "./field-encryption.server";
import { supabaseAdmin } from "./integrations/my-supabase/client.server";

// shopify_refresh_token (20261224120000_shopify_refresh_token.sql) isn't in the
// generated types until it's applied and they're regenerated; then this can be
// supabaseAdmin itself.
const db = supabaseAdmin as unknown as SupabaseClient;

export type ShopifyKeys = { accessToken: string; refreshToken: string | null; scope: string };
type KeysResult = ({ ok: true } & ShopifyKeys) | { ok: false; status: number; error: string };

/** Trades a consent code, or a refresh token, for a pair of keys. A call that
 *  never got an answer counts as a 503. */
export async function askShopifyForKeys(
  shop: string,
  grant: { code: string } | { refreshToken: string },
): Promise<KeysResult> {
  const body = new URLSearchParams({
    client_id: process.env.SHOPIFY_API_KEY ?? "",
    client_secret: process.env.SHOPIFY_API_SECRET ?? "",
    ...("code" in grant
      ? { code: grant.code, expiring: "1" }
      : { grant_type: "refresh_token", refresh_token: grant.refreshToken }),
  });
  let status = 503;
  let error = "no answer";
  try {
    const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: { Accept: "application/json" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok && typeof data.access_token === "string") {
      return {
        ok: true,
        accessToken: data.access_token,
        refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : null,
        scope: typeof data.scope === "string" ? data.scope : "",
      };
    }
    // A 200 with no key in it is Shopify misbehaving, not a refusal.
    status = res.ok ? 502 : res.status;
    error = typeof data.error === "string" ? data.error : "unknown";
  } catch {
    // Timed out or unreachable: the 503 above.
  }
  console.error("Shopify keys refused:", status, error);
  return { ok: false, status, error };
}

async function seal(storeId: string, keys: ShopifyKeys) {
  return {
    shopify_access_token: await encryptField(
      keys.accessToken,
      fieldContext.shopifyAccessToken(storeId),
    ),
    shopify_refresh_token: keys.refreshToken
      ? await encryptField(keys.refreshToken, fieldContext.shopifyRefreshToken(storeId))
      : null,
  };
}

/** Throws when it can't be saved, or when there's no encryption key: never a
 *  plaintext token. */
export async function saveShopifyConnection(storeId: string, shop: string, keys: ShopifyKeys) {
  const { error } = await db.from("store_credentials").upsert(
    {
      store_id: storeId,
      shopify_shop_domain: shop,
      ...(await seal(storeId, keys)),
      shopify_connected_at: new Date().toISOString(),
      shopify_scopes: keys.scope,
    },
    { onConflict: "store_id" },
  );
  if (error) throw new Error(error.message);
}

/**
 * Gives the store a fresh hour on its Shopify key.
 *
 * "reconnect": Shopify won't renew it, so the seller has to approve again.
 * "unavailable": Shopify or the database didn't answer. Nothing is lost: the
 * refresh token we hold keeps working until the one that replaces it is used.
 */
export async function renewShopifyKey(
  storeId: string,
): Promise<"ready" | "reconnect" | "unavailable"> {
  const { data, error } = await db
    .from("store_credentials")
    .select("shopify_shop_domain, shopify_access_token, shopify_refresh_token")
    .eq("store_id", storeId)
    .maybeSingle();
  if (error) {
    console.error("Shopify renew: lookup failed", error.message);
    return "unavailable";
  }
  if (!data?.shopify_shop_domain || !data.shopify_access_token) return "reconnect";
  // Connected before keys expired. Nothing to renew; it works until Shopify
  // says otherwise.
  if (!data.shopify_refresh_token) return "ready";

  const sealed: string = data.shopify_refresh_token;
  let refreshToken: string;
  try {
    refreshToken = await decryptField(sealed, fieldContext.shopifyRefreshToken(storeId));
  } catch (err) {
    console.error("Shopify renew: could not decrypt", err);
    return "unavailable";
  }

  const ask = () => askShopifyForKeys(data.shopify_shop_domain, { refreshToken });
  let keys = await ask();
  if (!keys.ok && keys.status >= 500) keys = await ask();

  // Only over the pair just read: a reconnect that finished meanwhile wins.
  const replace = (values: Record<string, unknown>) =>
    db
      .from("store_credentials")
      .update(values)
      .eq("store_id", storeId)
      .eq("shopify_refresh_token", sealed);

  if (!keys.ok) {
    if (keys.status >= 500 || keys.status === 429) return "unavailable";
    // Forgotten only when it's this connection that ended. Any other refusal
    // (our own app secret being wrong, say) must not disconnect sellers.
    if (keys.error === "invalid_grant") {
      const { error: clearError } = await replace({
        shopify_access_token: null,
        shopify_refresh_token: null,
        shopify_connected_at: null,
      });
      if (clearError) console.error("Shopify renew: could not clear", clearError.message);
    }
    return "reconnect";
  }

  try {
    // Shopify always sends the next refresh token; if it ever didn't, the one
    // we hold still works.
    const next = await seal(storeId, { ...keys, refreshToken: keys.refreshToken ?? refreshToken });
    const { error: saveError } = await replace(next);
    if (saveError) throw new Error(saveError.message);
  } catch (err) {
    console.error("Shopify renew: could not save", err);
    return "unavailable";
  }
  return "ready";
}

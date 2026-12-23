// The `state` on a seller's Shopify / Instagram connect, and what it binds.
//
// The attack it closes: a seller starts a connect for THEIR store, then gets
// another seller to open the provider's consent link and approve it. Signing
// only the store id into `state` let that finish -- the victim's Shopify or
// Instagram token landed under the attacker's store.
//
// So `state` now names who started it (store, user, a random nonce, an
// expiry, and whether the app started it), signed by us. The provider's
// redirect no longer finishes anything: the callback GET only passes the
// browser on to /connect/<provider>, and the connection is made by a POST from
// that page carrying the seller's own session. It goes through only when the
// signed-in caller is the user the state names and still owns the store. A
// phished victim's browser would post as the victim, which doesn't match, and
// the code never reaches the attacker's browser at all.
//
// A cookie can't do this here: the app approves in the phone's browser (a
// separate cookie jar from the app's WebView) and comes back through
// store.oakmonte.app://, so the session is the one thing both ends share. The
// provider's code is single-use, so a replayed finish fails at the provider.
//
// Keying as address-place.server.ts: derived from the service role key, so
// there is no new secret to configure and no unsigned fallback.

import { APP_STATE_PREFIX } from "@/lib/native/oauth";

export type ConnectProvider = "shopify" | "instagram";

export type ConnectState = {
  provider: ConnectProvider;
  storeId: string;
  userId: string;
  /** Started in the Android/iOS app: its return goes back to the app. */
  app: boolean;
  /** What the seller connected for: "replies" is Instagram auto-replies,
   *  which returns to that page and imports nothing. */
  purpose?: "import" | "replies";
};

const KEY_INFO = "oakmonte-connect-state-v1";
/** Long enough to sign in to Shopify or Facebook on the way, no longer. */
const TTL_SECONDS = 20 * 60;

let cachedKey: Promise<CryptoKey> | null = null;

function signingKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;
  const secret = process.env.MY_SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return Promise.reject(new Error("connect-state: no server secret"));
  cachedKey = crypto.subtle
    .importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
    ])
    .then((base) =>
      crypto.subtle
        .sign("HMAC", base, new TextEncoder().encode(KEY_INFO))
        .then((derived) =>
          crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, [
            "sign",
          ]),
        ),
    );
  return cachedKey;
}

function b64url(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromB64url(encoded: string): string | null {
  try {
    const bin = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

async function mac(payload: string): Promise<string> {
  const sig = await crypto.subtle.sign(
    "HMAC",
    await signingKey(),
    new TextEncoder().encode(payload),
  );
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** A fresh state for one connect attempt. An app attempt carries the app's
 *  usual `app.` prefix, so /connect/<provider> in the phone's browser knows
 *  to hand it back to the app before doing anything. */
export async function signConnectState(state: ConnectState): Promise<string> {
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  const payload = JSON.stringify([
    state.provider,
    state.storeId,
    state.userId,
    nonce,
    exp,
    state.app ? 1 : 0,
    state.purpose ?? "import",
  ]);
  const token = `${b64url(payload)}.${await mac(payload)}`;
  return state.app ? `${APP_STATE_PREFIX}${token}` : token;
}

/** What a state vouches for, if we signed it, it is unexpired and it is for
 *  this provider; otherwise null. */
export async function verifyConnectState(
  raw: unknown,
  provider: ConnectProvider,
): Promise<ConnectState | null> {
  if (typeof raw !== "string" || raw.length > 800) return null;
  const prefixed = raw.startsWith(APP_STATE_PREFIX);
  const token = prefixed ? raw.slice(APP_STATE_PREFIX.length) : raw;
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const payload = fromB64url(token.slice(0, dot));
  if (!payload) return null;
  try {
    if (!sameText(await mac(payload), token.slice(dot + 1))) return null;
    const [p, storeId, userId, , exp, app, purpose] = JSON.parse(payload) as [
      string,
      string,
      string,
      string,
      number,
      number,
      string | undefined,
    ];
    if (p !== provider || !(exp > Date.now() / 1000)) return null;
    if (prefixed !== (app === 1)) return null;
    if (typeof storeId !== "string" || typeof userId !== "string") return null;
    return {
      provider,
      storeId,
      userId,
      app: app === 1,
      purpose: purpose === "replies" ? "replies" : "import",
    };
  } catch {
    return null;
  }
}

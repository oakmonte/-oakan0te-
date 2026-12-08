import { ROOT_DOMAIN, storeFromHost } from "@/lib/store-host";

// What the app's sign-in (auth.ts) and a store shopper's sign-in
// (buyer-session.ts) share, kept apart from auth.ts so the storefront doesn't
// pull the whole of the seller sign-in into its bundle.

// Public: it is in every Google sign-in URL. Same client Supabase's Google
// provider is configured with, which is what lets Supabase accept its tokens.
export const GOOGLE_CLIENT_ID =
  "636975265244-5up1etkvuba1bum6a8k9a3ih2h0iereb.apps.googleusercontent.com";

export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// --- A store shopper signing in with Google or Apple -----------------------
//
// Every store has its own address (reazy.oakmonte.store, or the seller's own
// domain), and Google wants each return address listed by hand -- no
// wildcards. So the shopper's sign-in returns to the one address already
// listed, oakmonte.store/auth/callback, which bounces it straight back to the
// store page they were on (auth.callback.tsx). The store page finishes the
// sign-in: the nonce (Google) and PKCE verifier (Apple) live only in that
// page's storage, so what passes through the bounce is no use anywhere else.
//
// Google's return carries the store page in `state` (BUYER_STATE_PREFIX +
// encoded URL + "." + random); Apple's (via Supabase) in the BUYER_RETURN_PARAM
// query parameter, since Supabase owns Apple's state.

export const BUYER_STATE_PREFIX = "buyer.";
export const BUYER_RETURN_PARAM = "buyer_return";

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(encoded: string): string | null {
  try {
    const bin = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function encodeBuyerReturn(url: string): string {
  return toBase64Url(url);
}

/** The store page an encoded return names, or null if it isn't a URL. */
export function decodeBuyerReturn(encoded: string | null | undefined): URL | null {
  if (!encoded) return null;
  const text = fromBase64Url(encoded);
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** The store page inside a Google `state`, or null for any other state. */
export function buyerReturnFromState(state: string | null): URL | null {
  if (!state?.startsWith(BUYER_STATE_PREFIX)) return null;
  const body = state.slice(BUYER_STATE_PREFIX.length);
  return decodeBuyerReturn(body.slice(0, body.lastIndexOf(".")));
}

/** Whether Google/Apple can sign a shopper in here: everywhere except a
 *  seller's own domain, where the sign-in couldn't safely come back. */
export function buyerOAuthAvailable(): boolean {
  const host = window.location.hostname;
  if (host === ROOT_DOMAIN || host.endsWith(`.${ROOT_DOMAIN}`)) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  return !storeFromHost(host);
}

/** Where a shopper's sign-in returns before bouncing back: oakmonte.store for
 *  a store subdomain or a seller's own domain; this same address anywhere
 *  else (oakmonte.store/shop/x, a preview deploy, localhost). */
export function buyerRelayOrigin(): string {
  const { hostname, origin, protocol, port } = window.location;
  if (hostname === ROOT_DOMAIN || hostname.endsWith(`.${ROOT_DOMAIN}`)) {
    return `https://${ROOT_DOMAIN}`;
  }
  if (hostname.endsWith(".localhost")) return `${protocol}//localhost${port ? `:${port}` : ""}`;
  if (storeFromHost(hostname)) return `https://${ROOT_DOMAIN}`;
  return origin;
}

/** Whether the callback may bounce a shopper's sign-in to this host: only
 *  addresses Oakmonte serves itself, or the callback's own. Never a seller's
 *  own domain (see auth.callback.tsx safeBuyerReturn). */
export function isKnownReturnHost(hostname: string, here: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === here ||
    host === ROOT_DOMAIN ||
    host.endsWith(`.${ROOT_DOMAIN}`) ||
    host === "localhost" ||
    host.endsWith(".localhost")
  );
}

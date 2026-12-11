// Kept in the build by the named import below, not by this line (package.json
// sideEffects:false drops bare imports); left as the marker that it loads first.
// eslint-disable-next-line no-restricted-syntax
import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { isStorePath, STORE_COOKIE, storeFromHost } from "./lib/store-host";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Baseline security headers. Deliberately conservative: no script-src CSP,
// because this app inlines SSR hydration scripts and a wrong script-src breaks
// the whole page silently. What is here is the subset that cannot break a
// working page.
//
// `frame-ancestors 'none'` (plus the legacy X-Frame-Options) is the one that
// matters most right now — without it the sign-in, create-password and
// onboarding forms can be framed invisibly on another site and clickjacked.
//
// Permissions-Policy is intentionally NOT set: the capture flow needs camera
// and microphone, and a blanket policy here would disable them app-wide.
function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  // Ignored over plain http, so it is a no-op locally and active on Cloudflare.
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");

  // Response bodies are streams; reusing the original body avoids buffering.
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// A seller's own domain (amaka.com, custom-domains.server.ts): served exactly
// as that store's subdomain (amaka-store.oakmonte.store), which the router's
// rewrite already turns into the store's page (store-host.ts). The browser
// can't look the domain up synchronously, so the response carries the store's
// handle in a cookie that store-host.ts reads for the same rewrite.
async function forCustomDomain(
  request: Request,
): Promise<{ request: Request; handle: string } | null> {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  const { isOwnHost, storeForDomain } = await import("./lib/custom-domains.server");
  if (isOwnHost(host) || !host.includes(".")) return null;
  const handle = await storeForDomain(host).catch(() => null);
  if (!handle) return null;
  url.hostname = `${handle}.oakmonte.store`;
  return { request: new Request(url, request), handle };
}

function withStoreCookie(response: Response, handle: string): Response {
  const headers = new Headers(response.headers);
  headers.append(
    "Set-Cookie",
    `${STORE_COOKIE}=${handle}; Path=/; Max-Age=86400; Secure; SameSite=Lax`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// A store's own address shows the store and the buyer's way through it, never
// the seller app: /home there is the Website tab's "sign in to see your store",
// which is how a shopper pressing back on their order page ended up looking at
// it. Such a page load goes to the store's home instead (store-host.ts says
// which paths are the store's; the root route's beforeLoad covers in-app
// navigation).
function offStorePath(request: Request): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const url = new URL(request.url);
  return !!storeFromHost(url.hostname) && !isStorePath(url.pathname);
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const handler = await getServerEntry();
      const custom = await forCustomDomain(request).catch(() => null);
      if (offStorePath(custom?.request ?? request)) {
        let redirect = new Response(null, { status: 302, headers: { Location: "/" } });
        if (custom) redirect = withStoreCookie(redirect, custom.handle);
        return withSecurityHeaders(redirect);
      }
      let response = await handler.fetch(custom?.request ?? request, env, ctx);
      if (custom) response = withStoreCookie(response, custom.handle);
      return withSecurityHeaders(await normalizeCatastrophicSsrResponse(response));
    } catch (error) {
      console.error(error);
      return withSecurityHeaders(
        new Response(renderErrorPage(), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      );
    }
  },
};

// The apple-app-site-association file iOS fetches from
// https://oakmonte.store/.well-known/apple-app-site-association to decide which
// links open the native app (universal links) and which app may use the site's
// saved passwords/passkeys (webcredentials). Pure on purpose: the route only
// reads env vars and hands them here.

/** Apple Developer team ids are exactly 10 uppercase letters/digits. */
const TEAM_ID = /^[A-Z0-9]{10}$/;

export const DEFAULT_BUNDLE_ID = "store.oakmonte.app";

export function isValidTeamId(teamId: string | undefined | null): teamId is string {
  return typeof teamId === "string" && TEAM_ID.test(teamId);
}

export function appleAppId(teamId: string, bundleId: string): string {
  if (!isValidTeamId(teamId)) throw new Error("Invalid Apple team id");
  if (!bundleId) throw new Error("Missing bundle id");
  return `${teamId}.${bundleId}`;
}

type Component = { "/": string; exclude?: true; comment?: string };

// iOS checks components top to bottom and the first match wins, so every
// exclusion must come before the catch-all at the end.
export const APPLINK_COMPONENTS: readonly Component[] = [
  // Server handlers, never pages: a link to one must reach the server, not the app.
  { "/": "/api/*", exclude: true, comment: "server routes" },
  // This file and its siblings: Apple and other verifiers fetch these over HTTPS.
  { "/": "/.well-known/*", exclude: true, comment: "verification files" },
  // Sign-in returns come back through the store.oakmonte.app:// custom scheme,
  // not universal links; claiming /auth/callback would yank a sign-in that
  // finishes in Safari into an app that never started it.
  { "/": "/auth/*", exclude: true, comment: "auth callbacks" },
  // Paystack's callback_url is /order/<id>?t=<guest token> (api.orders.ts,
  // api.orders.$orderId.delivery-fee.ts). The return must land in the same
  // browser the payment ran in, or the payment page is left orphaned.
  { "/": "/order/*", exclude: true, comment: "payment returns" },
  // Staff tools are web-only (covers /staff, /staff/* and /staff-open).
  { "/": "/staff*", exclude: true, comment: "staff tools" },
  // Nothing is claimed yet (agreed with the Android app, 2026-12-03): every
  // link still opens in the browser. Universal links for shared posts, orders
  // and messages come later, for both apps at once, by adding a catch-all
  // { "/": "*" } here, after the excludes. The file is still needed now for
  // passkeys (webcredentials below).
];

export type AppleAppSiteAssociation = {
  applinks: { details: { appIDs: string[]; components: Component[] }[] };
  webcredentials: { apps: string[] };
};

export function buildAppleAppSiteAssociation({
  teamId,
  bundleId,
}: {
  teamId: string;
  bundleId: string;
}): AppleAppSiteAssociation {
  const appId = appleAppId(teamId, bundleId);
  return {
    applinks: {
      details: [{ appIDs: [appId], components: APPLINK_COMPONENTS.map((c) => ({ ...c })) }],
    },
    webcredentials: { apps: [appId] },
  };
}

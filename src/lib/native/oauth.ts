// Sign-in from inside the Android/iOS app.
//
// Google refuses to sign anyone in inside an embedded WebView (403
// disallowed_useragent), and the app IS a WebView. So in the app, Google (and
// Apple, for the same storage reason) runs in the phone's real browser -- a
// Chrome Custom Tab on Android -- and has to come back.
//
// The round trip keeps the web flow exactly: same Google client, same
// redirect, https://oakmonte.store/auth/callback. The app marks the attempt as
// its own (a state prefix for Google, an `app=1` query for Supabase/Apple).
// The return lands on /auth/callback in that browser, which sees the app's
// mark, knows it is in the wrong place, and forwards everything to
// store.oakmonte.app://auth/callback (on Android an intent: URL naming the
// app's package, so no other app can take it).
//
// Not an App Link / universal link on /auth/callback, on purpose: the phone's
// browser would then hand the website's own sign-ins to the app too, and the
// app doesn't hold their nonce. (Android manifest and iOS AASA both claim no
// paths for it.)
//
// The app receives that URL, turns it back into /auth/callback on our
// own origin (appReturnPath) and loads it in the WebView, where the ordinary
// web callback finishes the sign-in. That page holds the nonce / PKCE verifier
// that the attempt stored before leaving, which is also why a token caught in
// transit is useless to anyone else.
//
// The helpers above the line are pure (and tested in oauth.test.ts); the
// browser opener below only ever runs in the app.

import { hasNativePlugin, nativePlatform } from "./platform";

export const APP_SCHEME = "store.oakmonte.app";
/** Prefix on Google's `state` for an attempt started in the app. */
export const APP_STATE_PREFIX = "app.";
/** Query marker on the Supabase redirect (Apple) for the same purpose. */
export const APP_RETURN_PARAM = "app";

/** Every parameter a sign-in return carries, query and fragment together.
 *  Google puts its answer in the fragment, Supabase's PKCE code is in the
 *  query; nothing here depends on which. */
export function returnParams(url: URL): URLSearchParams {
  const params = new URLSearchParams(url.search);
  new URLSearchParams(url.hash.replace(/^#/, "")).forEach((value, key) => {
    if (!params.has(key)) params.set(key, value);
  });
  return params;
}

/** Whether this /auth/callback URL is the end of a sign-in the app started. */
export function isAppReturn(url: URL): boolean {
  const params = returnParams(url);
  return (
    params.get(APP_RETURN_PARAM) === "1" ||
    (params.get("state")?.startsWith(APP_STATE_PREFIX) ?? false)
  );
}

/** Where /auth/callback, loaded in the phone's browser by mistake, sends the
 *  sign-in on to the app. On Android an intent: URL naming the app's package,
 *  so no other installed app can answer for the scheme; elsewhere (iOS) the
 *  bare scheme. Everything goes in the query: the fragment of an intent: URL
 *  is the intent itself. */
export function appBounceUrl(url: URL, android: boolean): string {
  const query = returnParams(url).toString();
  if (android) {
    return `intent://auth/callback?${query}#Intent;scheme=${APP_SCHEME};package=${APP_SCHEME};end`;
  }
  return `${APP_SCHEME}://auth/callback?${query}`;
}

/** A seller's Shopify / Instagram connect, started in the app, comes back
 *  to /connect/<provider> in the phone's browser (connect-state.server.ts).
 *  That page sends it on here, to finish in the app where the seller is
 *  signed in. Same shapes as appBounceUrl. */
export const CONNECT_RETURN_PATH = /^\/connect\/(shopify|instagram)$/;

export function appConnectBounceUrl(provider: string, search: string, android: boolean): string {
  const query = search.replace(/^\?/, "");
  if (android) {
    return `intent://connect/${provider}?${query}#Intent;scheme=${APP_SCHEME};package=${APP_SCHEME};end`;
  }
  return `${APP_SCHEME}://connect/${provider}?${query}`;
}

/** The same-origin path to load in the app's WebView for a URL the app was
 *  opened with, or null when it isn't one of ours.
 *
 *  A sign-in return becomes /auth/callback again, shaped the way the web
 *  callback reads it: Google's answer in the fragment (finishGoogleSignIn),
 *  Supabase's code in the query (supabase-js picks it up on load). `app=1`
 *  stays on so the callback can tell an app return from a web one. */
export function appReturnPath(incoming: string, siteOrigin: string): string | null {
  let url: URL;
  try {
    url = new URL(incoming);
  } catch {
    return null;
  }

  const isCustomScheme = url.protocol === `${APP_SCHEME}:`;
  const isOurSite = url.origin === new URL(siteOrigin).origin;
  if (!isCustomScheme && !isOurSite) return null;

  // store.oakmonte.app://auth/callback parses as host "auth", path "/callback".
  const path = isCustomScheme ? `/${url.host}${url.pathname}` : url.pathname;
  if (CONNECT_RETURN_PATH.test(path)) return `${path}${url.search}`;
  if (path !== "/auth/callback") {
    // Any other link into the site (none are claimed yet) just opens there.
    return isOurSite ? `${url.pathname}${url.search}${url.hash}` : null;
  }

  const params = returnParams(url);
  params.delete(APP_RETURN_PARAM);
  const google = params.has("id_token") || params.get("state")?.startsWith(APP_STATE_PREFIX);
  if (google) return `/auth/callback?${APP_RETURN_PARAM}=1#${params.toString()}`;
  const query = params.toString();
  return `/auth/callback?${APP_RETURN_PARAM}=1${query ? `&${query}` : ""}`;
}

// ---------------------------------------------------------------------------

/** Opens a sign-in page in the phone's browser (Chrome Custom Tab /
 *  SFSafariViewController) and resolves once the user is back in the app --
 *  whether because it signed in (the callback then takes over the page) or
 *  because they closed it. App only. */
export async function openSignInBrowser(url: string): Promise<void> {
  // iOS: ASWebAuthenticationSession (ios/App/App/WebAuthSessionPlugin.swift).
  // The bounce to store.oakmonte.app:// ends the sheet and comes straight back
  // here: no "Open in Oakmonte?" prompt, nothing another app can intercept.
  // Cancelling rejects, which is "closed" like the browser path.
  if (nativePlatform() === "ios" && hasNativePlugin("WebAuthSession")) {
    const { registerPlugin } = await import("@capacitor/core");
    const session = registerPlugin<{
      start(options: { url: string; callbackScheme: string }): Promise<{ url: string }>;
    }>("WebAuthSession");
    try {
      const result = await session.start({ url, callbackScheme: APP_SCHEME });
      const path = appReturnPath(result.url, window.location.origin);
      if (path) window.location.replace(path);
    } catch {
      // Closed or failed: the page stays as it was, like a dismissed browser.
    }
    return;
  }

  const { Browser } = await import("@capacitor/browser");
  let finished!: () => void;
  const closed = new Promise<void>((resolve) => (finished = resolve));
  const listener = await Browser.addListener("browserFinished", () => finished());
  try {
    await Browser.open({ url, presentationStyle: "popover" });
    await closed;
  } finally {
    await listener.remove();
  }
}

/** Closes the sign-in browser if it is still up (the App Link usually takes
 *  it down on its own). Never throws. */
export async function closeSignInBrowser(): Promise<void> {
  try {
    const { Browser } = await import("@capacitor/browser");
    await Browser.close();
  } catch {
    // Nothing open, or nothing to close it with.
  }
}

import { ROOT_DOMAIN } from "@/lib/store-host";

// Whether this visitor lets us count their visits. Nigeria's data rules ask
// for a clear yes or no before analytics, so nothing is sent, and nothing of
// PostHog's is kept on the phone, until they say yes (analytics.ts).
//
// Kept in a cookie, so one answer covers oakmonte.store and every store on it (a
// store's own domain asks for itself). Safari drops a cookie set by a page after
// 7 days, so each visit renews it, and a no is also kept in localStorage. A yes
// isn't: another store can't see it to take it back, and it would outlive a no
// given there. Forgetting a yes only means asking again.

export type AnalyticsChoice = "yes" | "no";

const NAME = "oak_visits";
const SIX_MONTHS = 60 * 60 * 24 * 182;
const listeners = new Set<() => void>();

const isChoice = (v: unknown): v is AnalyticsChoice => v === "yes" || v === "no";

/** " Domain=..." when the page is on oakmonte.store or a store under it. */
export function sharedScope(hostname: string): string {
  return hostname === ROOT_DOMAIN || hostname.endsWith(`.${ROOT_DOMAIN}`)
    ? `; Domain=${ROOT_DOMAIN}; Secure`
    : "";
}

export function choiceFromCookie(cookie: string): AnalyticsChoice | null {
  const value = cookie.match(new RegExp(`(?:^|; )${NAME}=([^;]*)`))?.[1];
  return isChoice(value) ? value : null;
}

/** Null until they've answered. The cookie is always the newest answer. */
export function analyticsChoice(): AnalyticsChoice | null {
  if (typeof document === "undefined") return null;
  const fromCookie = choiceFromCookie(document.cookie);
  if (fromCookie) return fromCookie;
  try {
    return window.localStorage.getItem(NAME) === "no" ? "no" : null;
  } catch {
    return null; // private mode
  }
}

function writeCookie(choice: AnalyticsChoice) {
  document.cookie = `${NAME}=${choice}; Path=/; Max-Age=${SIX_MONTHS}; SameSite=Lax${sharedScope(window.location.hostname)}`;
}

export function saveAnalyticsChoice(choice: AnalyticsChoice) {
  writeCookie(choice);
  try {
    if (choice === "no") window.localStorage.setItem(NAME, choice);
    else window.localStorage.removeItem(NAME);
  } catch {
    /* the cookie still has it */
  }
  listeners.forEach((l) => l());
}

/** Starts the cookie's time again, once a visit. */
export function renewAnalyticsChoice() {
  const choice = analyticsChoice();
  if (choice) writeCookie(choice);
}

export function onAnalyticsChoice(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The browser's own "Do Not Track": already a no, so there's nothing to ask. */
export function doNotTrack(): boolean {
  if (typeof navigator === "undefined") return false;
  return navigator.doNotTrack === "1" || navigator.doNotTrack === "yes";
}

/** Pages where a question may appear: arriving somewhere, never in the middle
 *  of paying, posting, listing or signing in. */
export function mayAskOn(pathname: string): boolean {
  return /^\/(?:$|home\/?$|store\/?$|shop\/|learn(?:\/|$))/.test(pathname);
}

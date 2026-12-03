// Is this page running inside Oakmonte's Android or iOS app?
//
// The apps are the live site in a Capacitor WebView (capacitor.config.ts).
// Capacitor injects its bridge into every page of our origin before any of our
// code runs, as `window.Capacitor`, so answering needs no import: the website
// never loads @capacitor/core just to find out it isn't an app.
//
// The rule for native code: it runs only behind this check, from modules under
// src/lib/native/ that are imported dynamically, so the website's bundle and
// behaviour stay exactly as they were.
//
// Reads `window`: call it from an effect or an event handler, never while
// rendering (the server has no window and would render the other branch --
// the same hydration trap documented on isStandalone).

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  isPluginAvailable?: (name: string) => boolean;
};

function bridge(): CapacitorGlobal | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

/** True inside the Android or iOS app, false in every browser. */
export function isNativeApp(): boolean {
  return bridge()?.isNativePlatform?.() === true;
}

/** Which app, or null in a browser. */
export function nativePlatform(): "android" | "ios" | null {
  if (!isNativeApp()) return null;
  const platform = bridge()?.getPlatform?.();
  return platform === "android" || platform === "ios" ? platform : null;
}

/** Whether this build of the app has a given native plugin (an older install
 *  may predate one; the iOS app may not implement an Android-only one). */
export function hasNativePlugin(name: string): boolean {
  return isNativeApp() && bridge()?.isPluginAvailable?.(name) === true;
}

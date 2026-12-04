// "Turn it back on" for a refused camera or microphone inside the app.
//
// In a browser the fix lives in the browser's site settings. The Android app
// is a WebView with no such page, and after two refusals Android stops asking,
// so the only way back is the app's page in phone Settings. The
// OakmonteSettings plugin (android/.../AppSettingsPlugin.java) opens it.
// isNativeApp() and hasNativePlugin() are both safe to call on the website.

import { hasNativePlugin } from "./platform";

/** Whether this app can open its own Settings page. False on the website. */
export function canOpenAppSettings(): boolean {
  return hasNativePlugin("OakmonteSettings");
}

/** Opens the app's page in phone Settings. Never throws. */
export async function openAppSettings(): Promise<void> {
  try {
    // Dynamic: this file is imported by website components, and the website
    // must never download Capacitor.
    const { registerPlugin } = await import("@capacitor/core");
    await registerPlugin<{ open(): Promise<void> }>("OakmonteSettings").open();
  } catch (err) {
    console.error("Couldn't open app settings", err);
  }
}

/** True when getUserMedia failed because permission was refused, as opposed
 *  to no camera, or the camera being busy in another app. */
export function isPermissionRefusal(err: unknown): boolean {
  return (
    err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError")
  );
}

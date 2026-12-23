// Everything the Android/iOS app does when a page starts.
//
// Imported dynamically from the root route (src/routes/__root.tsx), and only
// when isNativeApp(), so none of this -- nor any Capacitor plugin -- reaches
// the website's bundle. Each part is independent and failure-tolerant: a
// plugin that throws must never stop the page from working as a website.

import type { AnyRouter } from "@tanstack/react-router";
import { appReturnPath, closeSignInBrowser } from "./oauth";
import { hasNativePlugin } from "./platform";
import { installSharePolyfill } from "./share";
import { clearHandoffFiles } from "./files";
import { hasNativePlugin, nativePlatform } from "./platform";

/** sessionStorage, not a module variable: the launch URL survives page
 *  reloads (Capacitor reports it for the life of the process), and the sign-in
 *  it carries does a full page load of its own. Without this the app would
 *  replay the same sign-in return on every reload. */
const LAUNCH_URL_KEY = "oak-launch-url-done";

export async function startNativeApp(router: AnyRouter): Promise<() => void> {
  const cleanups: Array<() => void> = [];
  const attempt = async (name: string, step: () => Promise<void> | void) => {
    try {
      await step();
    } catch (err) {
      console.error(`native app: ${name} failed`, err);
    }
  };

  // Before anything awaits: share rows check for navigator.share as they render.
  await attempt("share", () => installSharePolyfill());
  const handoffCleanup = clearHandoffFiles();

  const { App } = await import("@capacitor/app");

  // Sign-in coming back from the phone's browser (src/lib/native/oauth.ts),
  // and any other link the app is opened with. A full page load, not a router
  // navigation: the web callback relies on supabase-js reading the URL as the
  // page starts.
  const openLink = (url: string) => {
    const path = appReturnPath(url, window.location.origin);
    if (!path) return;
    void closeSignInBrowser();
    window.location.replace(path);
  };
  await attempt("launch link", async () => {
    const launch = await App.getLaunchUrl();
    if (!launch?.url || sessionStorage.getItem(LAUNCH_URL_KEY) === launch.url) return;
    sessionStorage.setItem(LAUNCH_URL_KEY, launch.url);
    openLink(launch.url);
  });
  await attempt("link listener", async () => {
    const handle = await App.addListener("appUrlOpen", ({ url }) => openLink(url));
    cleanups.push(() => void handle.remove());
  });

  // Android's back button and gesture. History back is what a browser does,
  // and it is what use-overlay-history.ts listens for: an open sheet, drawer
  // or PageSheet has its own history entry, so back closes it first. At the
  // first page there is nothing left to go back to, so the app steps aside to
  // the home screen like any Android app (Capacitor alone would ignore the
  // press there).
  await attempt("back button", async () => {
    const handle = await App.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack) window.history.back();
      else void App.minimizeApp();
    });
    cleanups.push(() => void handle.remove());
  });

  await attempt("status bar", async () => {
    cleanups.push(await followThemeColor());
  });

  await attempt("push", async () => {
    const { startNativePush } = await import("./push");
    cleanups.push(await startNativePush((path) => void router.navigate({ href: path })));
  });

  if (nativePlatform() === "ios" && hasNativePlugin("OakmonteBackgroundVideoUpload")) {
    await attempt("video upload recovery", async () => {
      await handoffCleanup;
      const { resumeIosPostUploads } = await import("@/lib/post-upload");
      const resume = () => void attempt("video upload recovery", resumeIosPostUploads);
      const handle = await App.addListener("appStateChange", ({ isActive }) => {
        if (isActive) resume();
      });
      window.addEventListener("online", resume);
      cleanups.push(() => {
        void handle.remove();
        window.removeEventListener("online", resume);
      });
      resume();
    });
  }

  // The first screen has rendered by now (this runs from the root's effect).
  await attempt("splash", async () => {
    const { SplashScreen } = await import("@capacitor/splash-screen");
    await SplashScreen.hide();
  });

  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

// ---- Status bar --------------------------------------------------------
// Match icon contrast to the page's theme color. Android builds with a
// fitted WebView also paint the native space around it with that color.

function rgbOf(color: string): [number, number, number] | null {
  const value = color.trim().toLowerCase();
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const digits =
      hex[1].length === 3
        ? hex[1]
            .split("")
            .map((d) => d + d)
            .join("")
        : hex[1];
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16)) as [number, number, number];
  }
  const rgb = value.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/** The theme-color a browser would use: the first tag whose media matches. */
function activeThemeColor(): string | null {
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const media = meta.getAttribute("media");
    if (media && !window.matchMedia(media).matches) continue;
    return meta.content || null;
  }
  return null;
}

export function isLightColor(color: string): boolean | null {
  const rgb = rgbOf(color);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  // 0.179: where black text and white text have equal contrast (WCAG).
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179;
}

async function followThemeColor(): Promise<() => void> {
  const { registerPlugin, SystemBars, SystemBarsStyle, SystemBarType } =
    await import("@capacitor/core");
  const chrome = hasNativePlugin("OakmonteWindowChrome")
    ? registerPlugin<{ setBackground(options: { color: string }): Promise<void> }>(
        "OakmonteWindowChrome",
      )
    : null;
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  let last: string | null = null;
  let frame = 0;

  const apply = () => {
    frame = 0;
    const color = activeThemeColor();
    const rgb = chrome
      ? (color && rgbOf(color)) || (scheme.matches ? [0, 0, 0] : [255, 255, 255])
      : null;
    const background = rgb
      ? "#" +
        rgb
          .map((component) => Math.min(255, Math.round(component)).toString(16).padStart(2, "0"))
          .join("")
      : null;
    const light = color ? isLightColor(color) : null;
    const style =
      light === null
        ? SystemBarsStyle.Default
        : light
          ? SystemBarsStyle.Light
          : SystemBarsStyle.Dark;
    const appearance = `${style}:${background ?? ""}`;
    if (appearance === last) return;
    last = appearance;
    if (chrome && background) void chrome.setBackground({ color: background }).catch(() => {});
    void SystemBars.setStyle(chrome ? { style } : { style, bar: SystemBarType.StatusBar }).catch(
      () => {},
    );
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(apply);
  };

  apply();
  const observer = new MutationObserver(schedule);
  observer.observe(document.head, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["content", "media"],
  });
  scheme.addEventListener("change", schedule);

  return () => {
    observer.disconnect();
    scheme.removeEventListener("change", schedule);
    if (frame) cancelAnimationFrame(frame);
  };
}

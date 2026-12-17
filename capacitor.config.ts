import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Oakmonte's Android and iOS apps: the live site in a native shell.
 *
 * Decided with Diadem on 2026-12-01: the app loads https://oakmonte.store
 * rather than a bundled copy. The site renders on the server and calls dozens
 * of /api routes on Vercel, so a bundled build would need an SPA output, an
 * absolute API base and CORS everywhere, and a store release for every fix.
 * Loading the live site means every Vercel deploy updates the app.
 *
 * Native features run only behind `isNativeApp()` (src/lib/native/platform.ts);
 * the website is unchanged.
 *
 * Point a build at another deployment (the sellers-only-test twin, which has
 * Paystack test keys) with CAP_SERVER_URL when syncing, e.g.
 *   CAP_SERVER_URL=https://oakmonte-git-sellers-only-test-sudo-50b8.vercel.app bunx cap sync android
 * That origin's /auth/callback must be listed in Google Cloud for Google
 * sign-in to come back.
 */
const site = (process.env.CAP_SERVER_URL || "https://oakmonte.store").replace(/\/+$/, "");
const bundledAndroid = process.env.CAP_BUNDLED_ANDROID === "1";

const config: CapacitorConfig = {
  // Permanent: Google Play and the App Store key the listing to it.
  appId: "store.oakmonte.app",
  appName: "Oakmonte",
  webDir: bundledAndroid ? "dist/android" : "native/www",
  // Lets the server and analytics tell the app from a browser tab. Not
  // matched by isInAppBrowser (src/lib/in-app-browser.ts).
  appendUserAgent: "OakmonteApp",
  backgroundColor: "#ffffff",
  server: bundledAndroid
    ? { androidScheme: "https", allowNavigation: [] }
    : {
        // Origin only: Capacitor turns this into the native bridge's allowed
        // origin, and a path here would be an invalid origin rule.
        url: site,
        // Same start page as the installed web app (manifest.webmanifest).
        // iOS refuses to start (exit(1), no crash report) unless a local file
        // exists at webDir + this path: native/www/welcome/index.html. Rename it
        // if this ever changes.
        appStartPath: "/welcome",
        // Shown only when the page itself can't be fetched (no connection on the
        // very first launch, before the service worker has saved anything). HTTP
        // errors render the site's own error pages; see MainActivity.java.
        errorPath: "app-offline.html",
        // Deliberately empty. Every host listed here is also granted the native
        // bridge (Capacitor adds it to the bridge's allowed origins), so payment
        // pages stay in the app through MainActivity's navigation rules instead.
        allowNavigation: [],
      },
  // android.webContentsDebuggingEnabled is left at Capacitor's default: on for
  // debug builds (chrome://inspect works), off for release.
  plugins: {
    SystemBars: {
      // The page already pads for env(safe-area-inset-*) (iOS standalone), so
      // it gets the real insets and draws under the bars.
      insetsHandling: "css",
      style: "DEFAULT",
      initialViewportFitValueHint: "cover",
    },
    SplashScreen: {
      // The page hides it as soon as the first screen has rendered
      // (src/lib/native/app.ts). The timeout is only the safety net for a page
      // that never runs our code -- the offline page, a Vercel error page --
      // which would otherwise sit behind the splash forever.
      launchAutoHide: true,
      launchShowDuration: 3000,
      backgroundColor: "#ffffff",
      showSpinner: false,
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
  },
};

export default config;

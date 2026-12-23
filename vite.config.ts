// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  // PostHog's ingestion, served from our own domain (lib/analytics.ts). On
  // Vercel, Nitro turns an external `proxy` rule into a CDN rewrite: no
  // function runs per event. Both regions, so the project's region is an env
  // var (VITE_PUBLIC_POSTHOG_REGION), not a code change. The type here only
  // lists preset/output, but the whole object is passed on to nitro().
  nitro: {
    routeRules: {
      "/relay/us/**": { proxy: "https://us.i.posthog.com/**" },
      "/relay/eu/**": { proxy: "https://eu.i.posthog.com/**" },
    },
    // Resized photos for link previews (lib/share-meta.ts, which must ask for
    // one of these widths): WhatsApp drops a picture over ~600 KB. Vercel only;
    // other presets ignore it.
    vercel: {
      config: {
        images: {
          domains: [],
          sizes: [384, 828],
          qualities: [75],
          remotePatterns: [{ protocol: "https", hostname: "^cdn\\.oakmonte\\.store$" }],
          minimumCacheTTL: 2678400,
        },
      },
    },
  } as { preset?: string },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    define: {
      // Baked in once per `vite build`, identically into the server and
      // client bundles of that same build — see use-build-freshness.ts,
      // which compares this against a freshly-fetched page's own copy to
      // detect that a newer deploy exists and self-reload.
      __BUILD_ID__: JSON.stringify(String(Date.now())),
    },
  },
});

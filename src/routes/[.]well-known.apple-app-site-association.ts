import { createFileRoute } from "@tanstack/react-router";
import {
  buildAppleAppSiteAssociation,
  DEFAULT_BUNDLE_ID,
  isValidTeamId,
} from "@/lib/apple-app-site-association";

// Universal links + webcredentials for the iOS app. Env is read per request so
// setting APPLE_TEAM_ID on Vercel takes effect without a code change. Until a
// valid team id is set this 404s: a file naming the wrong app is worse than
// none, because iOS caches it. Served directly (no redirect), as Apple requires.
export const Route = createFileRoute("/.well-known/apple-app-site-association")({
  server: {
    handlers: {
      GET: async () => {
        const teamId = process.env.APPLE_TEAM_ID?.trim();
        if (!isValidTeamId(teamId)) {
          return new Response("Not configured", {
            status: 404,
            headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
          });
        }
        const bundleId = process.env.APPLE_BUNDLE_ID?.trim() || DEFAULT_BUNDLE_ID;
        return Response.json(buildAppleAppSiteAssociation({ teamId, bundleId }), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { requireStoreOwner } from "@/lib/server-auth";
import { GRAPH_VERSION } from "@/lib/instagram-graph";
import { signConnectState } from "@/lib/connect-state.server";

/**
 * Step 1 of the Instagram connect flow: redirect the seller to Instagram.
 *
 * This lives here rather than in the import worker for the same reason the
 * Shopify routes do — it is two fast HTTP calls next to a session, and Render
 * is a background worker with no public URL. The worker only picks up the slow
 * media pull afterwards, via import_jobs.
 *
 * State names this seller and store, signed (connect-state.server.ts); the
 * connection is only made by a signed-in POST from that same seller
 * (api.instagram.callback.ts).
 */
export const Route = createFileRoute("/api/instagram/connect")({
  server: {
    handlers: {
      // POST, not a redirecting GET: this used to be unauthenticated, taking
      // `storeId` off the query string and signing it into `state`. The
      // callback treated that signature as proof of ownership, but it only
      // proves the server signed it, never who asked — so anyone could mint a
      // valid state for any store id. A browser cannot attach an Authorization
      // header to a top-level navigation, so the client posts here and then
      // navigates to the returned `url`.

      POST: async ({ request }: { request: Request }) => {
        let body: { storeId?: string; app?: boolean; purpose?: string };
        try {
          body = await request.json();
        } catch {
          return Response.json({ error: "Invalid request body" }, { status: 400 });
        }

        const owns = await requireStoreOwner(request, body.storeId ?? null);
        if (!owns.ok) return owns.response;
        const storeId = owns.value.storeId;

        const appId = process.env.IG_APP_ID;
        const redirectUri = process.env.IG_REDIRECT_URI;
        const secret = process.env.IG_APP_SECRET;

        if (!appId || !redirectUri || !secret) {
          console.error("Instagram connect: missing IG_APP_ID / IG_REDIRECT_URI / IG_APP_SECRET");
          return Response.json({ error: "Instagram is not configured" }, { status: 500 });
        }

        let state: string;
        try {
          state = await signConnectState({
            provider: "instagram",
            storeId,
            userId: owns.value.user.id,
            app: body.app === true,
            purpose: body.purpose === "replies" ? "replies" : "import",
          });
        } catch (err) {
          console.error("Instagram connect: could not sign state", err);
          return Response.json({ error: "Instagram is not configured" }, { status: 500 });
        }

        // Unified login (Facebook Login for Business with an "Instagram Login
        // Compatible" configuration). Meta no longer offers Instagram Business
        // Login (instagram.com/oauth/authorize) to new apps, and this app was
        // created after that cut-off. Permissions come from the configuration,
        // not a `scope` param — edit them on the configuration in the dashboard.
        // The config id is not a secret; IG_CONFIG_ID overrides the default.
        const params = new URLSearchParams({
          client_id: appId,
          config_id: process.env.IG_CONFIG_ID || "2010293486317847",
          redirect_uri: redirectUri,
          response_type: "code",
          override_default_response_type: "true",
          state,
        });

        return Response.json({
          url: `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`,
        });
      },
    },
  },
});

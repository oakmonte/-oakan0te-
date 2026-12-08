import { createFileRoute } from "@tanstack/react-router";
import { requireStoreOwner } from "@/lib/server-auth";
import { signConnectState } from "@/lib/connect-state.server";

// Step 1 of the Shopify connect flow: hand the caller the authorize URL.
//
// SECURITY — why this is a POST and not a redirecting GET:
// it used to be an unauthenticated GET that took `storeId` off the query
// string and HMAC-signed it into `state`. The callback then treated that
// signature as proof of ownership, but a signature only proves the server
// signed it — never who asked. Anyone could mint a valid `state` for any store
// id (and `stores` has RLS off, so every id is readable), then complete the
// install against a store they do not own.
//
// Requiring a session and checking ownership here removes that. A POST is used
// because the browser cannot attach an Authorization header to a top-level
// navigation — the client posts, then navigates to the returned `url`.
//
// The state names this seller and store, signed (connect-state.server.ts), and
// the connection is only made by a signed-in POST from that same seller
// (api.shopify.callback.tsx), so a consent link phished to someone else can't
// land their Shopify under this store.
const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;

export const Route = createFileRoute("/api/shopify/install")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        let body: { shop?: string; storeId?: string; app?: boolean };
        try {
          body = await request.json();
        } catch {
          return Response.json({ error: "Invalid request body" }, { status: 400 });
        }

        const shop = body.shop?.trim().toLowerCase();
        if (!shop || !SHOP_DOMAIN.test(shop)) {
          // The old check was `shop.endsWith(".myshopify.com")`, which a value
          // like "evil.com#x.myshopify.com" satisfies — the browser would then
          // be redirected to evil.com with everything after # as a fragment.
          return Response.json({ error: "invalid shop domain" }, { status: 400 });
        }

        const owns = await requireStoreOwner(request, body.storeId ?? null);
        if (!owns.ok) return owns.response;
        const storeId = owns.value.storeId;

        const clientId = process.env.SHOPIFY_API_KEY;
        const scopes = process.env.SHOPIFY_SCOPES;
        const redirectUri = process.env.SHOPIFY_REDIRECT_URI;
        if (!process.env.SHOPIFY_API_SECRET || !clientId || !scopes || !redirectUri) {
          console.error("Shopify install: missing SHOPIFY_* environment configuration");
          return Response.json({ error: "Shopify is not configured" }, { status: 500 });
        }

        let state: string;
        try {
          state = await signConnectState({
            provider: "shopify",
            storeId,
            userId: owns.value.user.id,
            app: body.app === true,
          });
        } catch (err) {
          console.error("Shopify install: could not sign state", err);
          return Response.json({ error: "Shopify is not configured" }, { status: 500 });
        }

        const params = new URLSearchParams({
          client_id: clientId,
          scope: scopes,
          redirect_uri: redirectUri,
          state,
        });

        return Response.json({ url: `https://${shop}/admin/oauth/authorize?${params}` });
      },
    },
  },
});

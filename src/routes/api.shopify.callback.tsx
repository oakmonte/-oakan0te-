import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin as supabase } from "@/lib/integrations/my-supabase/client.server";
import { encryptField, fieldContext } from "@/lib/field-encryption.server";
import { verifyConnectState } from "@/lib/connect-state.server";
import { requireStoreOwner } from "@/lib/server-auth";

// Step 2 of the Shopify connect flow, in two halves (connect-state.server.ts):
//
// GET  -- where Shopify sends the merchant back. Finishes nothing: it passes the
//         browser on to /connect/shopify with every parameter, unchanged.
// POST -- that page, signed in, sends the parameters here. The connection is
//         made only when the caller is the seller the state names and still
//         owns the store, so a consent link phished to another seller finishes
//         nowhere.

const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const Route = createFileRoute("/api/shopify/callback")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const url = new URL(request.url);
        return new Response(null, {
          status: 302,
          headers: { Location: `/connect/shopify${url.search}`, "Cache-Control": "no-store" },
        });
      },

      POST: async ({ request }: { request: Request }) => {
        let body: { query?: string };
        try {
          body = await request.json();
        } catch {
          return Response.json({ error: "Invalid request body" }, { status: 400 });
        }
        const params = new URLSearchParams(
          typeof body.query === "string" ? body.query.slice(0, 4000) : "",
        );
        const shop = params.get("shop")?.toLowerCase() ?? null;
        const code = params.get("code");
        const hmac = params.get("hmac");

        if (!shop || !code || !hmac || !SHOP_DOMAIN.test(shop)) {
          return Response.json({ error: "Shopify didn't send everything back." }, { status: 400 });
        }

        const secret = process.env.SHOPIFY_API_SECRET;
        if (!secret) {
          console.error("Shopify callback: missing SHOPIFY_API_SECRET");
          return Response.json({ error: "Shopify is not configured" }, { status: 500 });
        }

        // Shopify's own HMAC over its parameters: they really came from Shopify.
        const message = Array.from(params.entries())
          .filter(([k]) => k !== "hmac")
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${k}=${v}`)
          .join("&");
        if (!sameText(await hmacHex(secret, message), hmac)) {
          return Response.json({ error: "HMAC validation failed" }, { status: 401 });
        }

        // Our state: who started this, for which store.
        const state = await verifyConnectState(params.get("state"), "shopify");
        if (!state) {
          return Response.json(
            { error: "This connection expired. Start it again from your dashboard." },
            { status: 400 },
          );
        }

        // And the caller is that seller, still owning that store.
        const owns = await requireStoreOwner(request, state.storeId);
        if (!owns.ok) return owns.response;
        if (owns.value.user.id !== state.userId) {
          return Response.json(
            { error: "This Shopify approval was started by another account." },
            { status: 403 },
          );
        }
        const storeId = state.storeId;

        // exchange code for access token
        const tokenRes = await fetch(`https://${shop}/admin/oauth/access_token`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_id: process.env.SHOPIFY_API_KEY,
            client_secret: secret,
            code,
          }),
        });

        if (!tokenRes.ok) {
          const text = await tokenRes.text();
          console.error("Shopify token exchange failed:", tokenRes.status, text);
          return Response.json({ error: "token exchange failed" }, { status: 400 });
        }

        const { access_token, scope } = await tokenRes.json();

        // Stored encrypted; the import worker decrypts it with the same
        // fieldContext. No key configured means no connection, not a
        // plaintext token.
        let sealedToken: string;
        try {
          sealedToken = await encryptField(access_token, fieldContext.shopifyAccessToken(storeId));
        } catch (err) {
          console.error("Shopify callback: could not encrypt token", err);
          return Response.json({ error: "could not save the connection" }, { status: 500 });
        }

        const { error } = await supabase.from("store_credentials").upsert(
          {
            store_id: storeId,
            shopify_shop_domain: shop,
            shopify_access_token: sealedToken,
            shopify_connected_at: new Date().toISOString(),
            shopify_scopes: scope,
          },
          { onConflict: "store_id" },
        );

        if (error) {
          console.error("Shopify callback: could not save credentials", error);
          return Response.json({ error: "could not save the connection" }, { status: 500 });
        }

        return Response.json({ redirect: "/store?shopify=connected" });
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { encryptField, fieldContext } from "@/lib/field-encryption.server";
import { GRAPH_BASE, GRAPH_HOST } from "@/lib/instagram-graph";
import { verifyConnectState } from "@/lib/connect-state.server";
import { requireStoreOwner } from "@/lib/server-auth";

/**
 * Step 2 of the Instagram connect flow.
 *
 * GET is where Meta sends the seller back. It finishes nothing: it passes the
 * browser on to /connect/instagram with every parameter. POST, from that page
 * with the seller signed in, does the work -- only when the caller is the
 * seller the state names and still owns the store (connect-state.server.ts).
 *
 * The POST exchanges the code for a token, upgrades it to a long-lived one,
 * stores it, and enqueues an import job. It deliberately does NOT pull any
 * media. A seller connecting for auto-replies (state.purpose) gets no import
 * job, and goes back to that page.
 *
 * The previous implementation (oakmonte-backend/ig-mmu/ig-server.js) downloaded
 * every post and uploaded it to Bunny inside this request. That fails two ways:
 * the short-lived token expires in an hour, and a seller with a few hundred
 * posts sits on a hanging redirect for minutes with no progress and no way to
 * retry. Handing the work to import_jobs makes the redirect instant and the
 * work resumable.
 */
/**
 * Which Instagram account did the seller connect? Unified login's token can
 * be a Facebook user token or a business system-user token, and each exposes
 * the Instagram account differently, so try each shape in turn. Ids are read
 * as strings: Graph returns them quoted, and 17-19 digit ids lose precision
 * as JSON numbers.
 */
async function findInstagramUserId(token: string): Promise<string | null> {
  const get = async (path: string) => {
    const res = await fetch(`${GRAPH_BASE}${path}&access_token=${encodeURIComponent(token)}`);
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) console.warn("Instagram account lookup failed:", path, res.status, body);
    return res.ok ? body : null;
  };
  type Row = { id?: string; instagram_business_account?: { id?: string } };

  // Facebook Pages the seller manages, each with its linked Instagram account.
  const pages = await get("/me/accounts?fields=instagram_business_account");
  const viaPage = ((pages?.data as Row[] | undefined) ?? []).find(
    (p) => p.instagram_business_account?.id,
  );
  if (viaPage?.instagram_business_account?.id) return String(viaPage.instagram_business_account.id);

  // Instagram accounts assigned through a business portfolio.
  const assigned = await get("/me/assigned_instagram_accounts?fields=id");
  const first = ((assigned?.data as Row[] | undefined) ?? [])[0];
  if (first?.id) return String(first.id);

  // "Continue with Instagram": /me may be the Instagram account itself.
  const me = await get("/me?fields=id,username");
  if (me?.username && me.id) return String(me.id);

  console.error("Instagram callback: no Instagram account on this token", { pages, assigned, me });
  return null;
}

function done(path: string) {
  return Response.json({ redirect: path });
}

/** Where the seller started, with why it didn't work. */
const failTo = (replies: boolean) => (reason: string) =>
  done(
    replies
      ? `/store/instagram?error=${encodeURIComponent(reason)}`
      : `/store/products?instagram=error&reason=${encodeURIComponent(reason)}`,
  );

export const Route = createFileRoute("/api/instagram/callback")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const url = new URL(request.url);
        return new Response(null, {
          status: 302,
          headers: { Location: `/connect/instagram${url.search}`, "Cache-Control": "no-store" },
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
        const code = params.get("code");
        const error = params.get("error");
        const errorDescription = params.get("error_description");
        // Our state: who started this, for which store, and from which page.
        const state = await verifyConnectState(params.get("state"), "instagram");
        const forReplies = state?.purpose === "replies";
        // An attempt we can't read came from the only page that offers this.
        const fail = failTo(state?.purpose !== "import");

        // The seller pressed Cancel on Instagram's consent screen.
        if (error) {
          console.log("Instagram OAuth declined:", error, errorDescription);
          return fail(errorDescription ?? error);
        }

        if (!code) return fail("missing code");

        const secret = process.env.IG_APP_SECRET;
        const appId = process.env.IG_APP_ID;
        const redirectUri = process.env.IG_REDIRECT_URI;

        if (!secret || !appId || !redirectUri) {
          console.error("Instagram callback: missing app credentials");
          return fail("Instagram is not configured");
        }

        // The caller must be the seller the state names, still owning that store.
        if (!state) return fail("This connection expired. Start it again.");
        const owns = await requireStoreOwner(request, state.storeId);
        if (!owns.ok) return owns.response;
        if (owns.value.user.id !== state.userId) {
          return fail("This Instagram approval was started by another account.");
        }
        const storeId = state.storeId;

        // ---- exchange the code for a token (unified login) -----------------
        // Unified login codes exchange on graph.facebook.com; the old
        // api.instagram.com endpoint rejects them. See src/lib/instagram-graph.ts.
        const tokenRes = await fetch(
          `${GRAPH_BASE}/oauth/access_token?${new URLSearchParams({
            client_id: appId,
            client_secret: secret,
            redirect_uri: redirectUri,
            code,
          }).toString()}`,
        );
        const tokenData = (await tokenRes.json().catch(() => ({}))) as {
          access_token?: string;
          expires_in?: number;
        };

        if (!tokenRes.ok || !tokenData.access_token) {
          console.error("Instagram token exchange failed:", tokenRes.status, tokenData);
          return fail("token exchange failed");
        }

        let accessToken = tokenData.access_token;
        let expiresIn = tokenData.expires_in ?? null;

        // ---- upgrade a short-lived token -----------------------------------
        // Unified login often returns a token that never expires (no
        // expires_in). When it is short-lived (hours), swap it for a ~60-day
        // one: the worker's media pull runs later and re-runs weeks later.
        if (expiresIn !== null && expiresIn < 24 * 60 * 60) {
          const longLivedRes = await fetch(
            `${GRAPH_BASE}/oauth/access_token?${new URLSearchParams({
              grant_type: "fb_exchange_token",
              client_id: appId,
              client_secret: secret,
              fb_exchange_token: accessToken,
            }).toString()}`,
          );
          const longLived = (await longLivedRes.json().catch(() => ({}))) as {
            access_token?: string;
            expires_in?: number;
          };
          if (longLivedRes.ok && longLived.access_token) {
            accessToken = longLived.access_token;
            expiresIn = longLived.expires_in ?? null;
          } else {
            // Not fatal: the short-lived token still covers an import queued now.
            console.warn("Instagram long-lived exchange failed", longLivedRes.status, longLived);
          }
        }
        const expiresAt =
          expiresIn !== null ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;

        // ---- find the seller's Instagram professional account --------------
        const instagramUserId = await findInstagramUserId(accessToken);
        if (!instagramUserId) {
          return fail("no Instagram professional account found on this login");
        }

        const { supabaseAdmin: supabase } =
          await import("@/lib/integrations/my-supabase/client.server");

        // Stored encrypted; see field-encryption.server.ts.
        let sealedToken: string;
        try {
          sealedToken = await encryptField(accessToken, fieldContext.instagramAccessToken(storeId));
        } catch (err) {
          console.error("Instagram callback: could not encrypt token", err);
          return fail("could not save the Instagram connection");
        }

        const credentialsPayload = {
          store_id: storeId,
          instagram_user_id: instagramUserId,
          instagram_access_token: sealedToken,
          instagram_token_expires_at: expiresAt,
          instagram_connected_at: new Date().toISOString(),
        };

        const { error: credentialsError } = await supabase
          .from("store_credentials")
          .upsert(credentialsPayload, { onConflict: "store_id" });

        if (credentialsError) {
          console.error("Failed to store Instagram credentials:", credentialsError.message);
          return fail("could not save the Instagram connection");
        }

        if (forReplies) {
          const { repliesReconnected } = await import("@/lib/instagram-replies.server");
          await repliesReconnected(storeId);
          return done("/store/instagram?connected=true");
        }

        // ---- enqueue the media pull ---------------------------------------
        const jobPayload = {
          store_id: storeId,
          platform: "instagram",
          status: "pending",
          // Unified login tokens only work on graph.facebook.com; the worker
          // must call that host (not graph.instagram.com) with this token.
          metadata: { graph_host: GRAPH_HOST },
        };

        const { data: job, error: jobError } = await supabase
          .from("import_jobs")
          .insert(jobPayload)
          .select("id")
          .single();

        if (jobError) {
          // The connection itself succeeded, so say so rather than implying
          // the whole thing failed — the seller can trigger an import again
          // without reconnecting.
          console.error("Failed to enqueue Instagram import:", jobError.message);
          return done("/store/products?instagram=connected&import=failed");
        }

        return done(`/store/products?instagram=connected&job=${job.id}`);
      },
    },
  },
});

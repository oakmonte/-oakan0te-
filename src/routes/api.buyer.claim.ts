import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { getRequestUser } from "@/lib/server-auth";

// A store's buyer just signed in with an email code (buyer-session.ts): move
// what they did as the anonymous buyer -- orders, offers, saved addresses,
// enquiry chats -- onto the account they signed in to.
//
// Both sessions are proven, not trusted: the caller's bearer token is the
// account (a real, non-anonymous sign-in), and `anonToken` is the anonymous
// buyer's own access token, which only the browser that was that buyer holds.
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store, private" } });

export const Route = createFileRoute("/api/buyer/claim")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const user = await getRequestUser(request);
        if (!user || user.anonymous) return json({ error: "Sign in first." }, 401);

        const body = (await request.json().catch(() => null)) as { anonToken?: unknown } | null;
        const anonToken = typeof body?.anonToken === "string" ? body.anonToken : "";
        if (!anonToken) return json({ error: "Nothing to carry over." }, 400);

        let anonId: string | null = null;
        try {
          const { data } = await supabaseAdmin.auth.getUser(anonToken);
          if (data.user?.is_anonymous) anonId = data.user.id;
        } catch {
          anonId = null;
        }
        if (!anonId) return json({ error: "Nothing to carry over." }, 400);

        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- function is newer than types.ts
        const { error } = await (supabaseAdmin as any).rpc("claim_anonymous_buyer", {
          p_from: anonId,
          p_to: user.id,
        });
        if (error) {
          console.error("buyer claim failed", error);
          return json({ error: "Couldn't carry over your orders." }, 500);
        }
        return json({ ok: true });
      },
    },
  },
});

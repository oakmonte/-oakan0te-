import { createFileRoute } from "@tanstack/react-router";
import { claimReferral, referralSummary } from "@/lib/referrals.server";
import { getRequestUser } from "@/lib/server-auth";

// Seller invites (lib/referrals.ts). GET: the caller's own credit and who they
// invited. POST { store }: "that store invited me", sent as a new seller opens
// their first store.
const NO_STORE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

export const Route = createFileRoute("/api/referrals")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const user = await getRequestUser(request);
        if (!user || user.anonymous) return json({ error: "Not signed in" }, 401);
        try {
          return json(await referralSummary(user.id));
        } catch (err) {
          console.error("referral summary failed", err);
          return json({ error: "Couldn't load your invites." }, 500);
        }
      },
      POST: async ({ request }: { request: Request }) => {
        const user = await getRequestUser(request);
        if (!user || user.anonymous) return json({ error: "Not signed in" }, 401);
        const body = (await request.json().catch(() => null)) as { store?: unknown } | null;
        const store = typeof body?.store === "string" ? body.store.trim() : "";
        if (!store || store.length > 64) return json({ error: "Bad request" }, 400);
        const result = await claimReferral(user.id, store);
        // Why it didn't count is nothing the new seller can act on.
        return result === "error"
          ? json({ error: "Try again" }, 500)
          : json({ ok: result === "claimed" || result === "already" });
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { untypedTable } from "@/lib/integrations/my-supabase/untyped";
import { bearer } from "@/lib/server-auth";

// The Android/iOS app registers the phone it runs on for push notifications
// (src/lib/native/push.ts), and drops it again on sign-out.
//
//   POST   { token, platform: "android" | "ios" }   this phone now belongs to the caller
//   DELETE { token }                                  forget it (only the caller's own)
//
// push_devices has RLS on and no policies (migration 20261201120000), so this
// handler is the only way in, and the caller comes from the session, never the
// body. Anonymous accounts (storefront buyers chatting without signing up) are
// refused: a push for them would follow a throwaway session around a phone.

const NO_STORE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

async function caller(request: Request) {
  const token = bearer(request);
  if (!token) return null;
  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data.user) return null;
    return { id: data.user.id, anonymous: data.user.is_anonymous === true };
  } catch {
    return null;
  }
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function validToken(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 4096;
}

export const Route = createFileRoute("/api/push/devices")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const user = await caller(request);
        if (!user) return json({ error: "Not signed in" }, 401);
        if (user.anonymous) return json({ error: "Sign in to get notifications" }, 403);
        const body = await readBody(request);
        if (!body || !validToken(body.token)) return json({ error: "Invalid token" }, 400);
        if (body.platform !== "android" && body.platform !== "ios") {
          return json({ error: "Invalid platform" }, 400);
        }
        const { error } = await untypedTable(supabaseAdmin, "push_devices").upsert(
          {
            token: body.token,
            user_id: user.id,
            platform: body.platform,
            last_seen_at: new Date().toISOString(),
          },
          { onConflict: "token" },
        );
        if (error) {
          console.error("push devices: register failed", error);
          return json({ error: "Couldn't register this phone" }, 500);
        }
        return json({ ok: true });
      },

      DELETE: async ({ request }: { request: Request }) => {
        const user = await caller(request);
        if (!user) return json({ error: "Not signed in" }, 401);
        const body = await readBody(request);
        if (!body || !validToken(body.token)) return json({ error: "Invalid token" }, 400);
        const { error } = await untypedTable(supabaseAdmin, "push_devices")
          .delete()
          .eq("token", body.token)
          .eq("user_id", user.id);
        if (error) {
          console.error("push devices: unregister failed", error);
          return json({ error: "Couldn't forget this phone" }, 500);
        }
        return json({ ok: true });
      },
    },
  },
});

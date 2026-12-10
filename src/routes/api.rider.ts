import { createFileRoute } from "@tanstack/react-router";
import { newRiderKey, readCodeInput } from "@/lib/delivery-code";
import { riderConfirm, riderDevice, riderWho, type RiderMode } from "@/lib/delivery-code.server";

// The rider page's API (oakmonte.store/rider, delivery-code.ts). No sign-in and
// no link: the rider picks Collect or Deliver and sends the code. The phone is
// known by a random cookie set here (RIDER_COOKIE): Collect ties the order to
// it, and Deliver only checks orders it collected (riderConfirm). The answer
// never says which order or what's in it.
const NO_STORE = { "Cache-Control": "no-store, private" } as const;
const RIDER_COOKIE = "oak_rider";
// Long enough to outlast any delivery; refreshed on every use.
const COOKIE_DAYS = 60;

function json(body: unknown, status = 200, cookie?: string) {
  const headers: Record<string, string> = { ...NO_STORE };
  if (cookie) {
    headers["Set-Cookie"] =
      `${RIDER_COOKIE}=${cookie}; Path=/api/rider; Max-Age=${COOKIE_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;
  }
  return Response.json(body, { status, headers });
}

function readCookie(request: Request): string | null {
  const raw = request.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== RIDER_COOKIE) continue;
    const value = rest.join("=");
    return /^[A-Za-z0-9_-]{22}$/.test(value) ? value : null;
  }
  return null;
}

export const Route = createFileRoute("/api/rider")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const body = (await request.json().catch(() => null)) as {
          mode?: unknown;
          code?: unknown;
        } | null;
        const mode: RiderMode | null =
          body?.mode === "collect" || body?.mode === "deliver" ? body.mode : null;
        if (!mode) return json({ error: "Bad request" }, 400);
        const address =
          request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
          request.headers.get("x-real-ip") ||
          "unknown";
        const token = readCookie(request) ?? newRiderKey();
        const result = await riderConfirm(
          mode,
          readCodeInput(body?.code),
          await riderWho(address),
          await riderDevice(token),
        );
        if (result.ok) return json({ ok: true }, 200, token);
        const status = result.state === "limited" ? 429 : result.state === "busy" ? 503 : 409;
        return json(
          {
            ok: false,
            state: result.state,
            triesLeft: "triesLeft" in result ? result.triesLeft : null,
          },
          status,
          token,
        );
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { readCodeInput } from "@/lib/delivery-code";
import { riderConfirm, riderWho, type RiderMode } from "@/lib/delivery-code.server";

// The rider page's API (oakmonte.store/rider, delivery-code.ts). No sign-in and
// no link: the rider picks Collect or Deliver and sends the code, and the code
// alone finds the order. Codes are 10 digits and unique, and every network gets
// RIDER_WRONG_PER_HOUR wrong codes an hour (riderConfirm), so they can't be
// guessed. The answer never says which order or what's in it.
const NO_STORE = { "Cache-Control": "no-store, private" } as const;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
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
        const result = await riderConfirm(mode, readCodeInput(body?.code), await riderWho(address));
        if (result.ok) return json({ ok: true });
        const status = result.state === "limited" ? 429 : result.state === "busy" ? 503 : 409;
        return json(
          {
            ok: false,
            state: result.state,
            triesLeft: "triesLeft" in result ? result.triesLeft : null,
          },
          status,
        );
      },
    },
  },
});

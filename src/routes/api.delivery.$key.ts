import { createFileRoute } from "@tanstack/react-router";
import { confirmPickup, confirmWithCode, riderView } from "@/lib/delivery-code.server";
import { readCodeInput } from "@/lib/delivery-code";

// The rider link's API (/d/<key>, delivery-code.ts). No sign-in: holding the
// link is the permission, and the link alone does nothing -- the seller's
// pickup PIN records the collection ({ step: "pickup" }), and only the buyer's
// code delivers the order, five tries per order ({ step: "delivery" },
// confirmWithCode). The key is 128 random bits, so links can't be guessed
// either. An unknown key is a 404.
const NO_STORE = { "Cache-Control": "no-store, private" } as const;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export const Route = createFileRoute("/api/delivery/$key")({
  server: {
    handlers: {
      GET: async ({ params }: { params: { key: string } }) => {
        const view = await riderView(params.key);
        return view ? json(view) : json({ error: "Not found" }, 404);
      },
      POST: async ({ request, params }: { request: Request; params: { key: string } }) => {
        const body = (await request.json().catch(() => null)) as {
          step?: unknown;
          code?: unknown;
        } | null;
        const code = readCodeInput(body?.code);
        const result =
          body?.step === "pickup"
            ? await confirmPickup(params.key, code)
            : await confirmWithCode(params.key, code);
        if (result.ok) return json({ ok: true });
        if (result.state === "not_found") return json({ error: "Not found" }, 404);
        return json({ ok: false, state: result.state, triesLeft: result.triesLeft ?? null }, 409);
      },
    },
  },
});

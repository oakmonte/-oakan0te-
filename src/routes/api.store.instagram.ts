import { createFileRoute } from "@tanstack/react-router";
import { cleanKeywords, DEFAULT_OPENING, MAX_OPENING_LENGTH } from "@/lib/instagram-replies";
import { replySettings, saveReplySettings } from "@/lib/instagram-replies.server";
import { requireOwnStore } from "@/lib/server-auth";

// The caller's own Instagram auto-replies: on or off, the words that trigger
// one, and how the message opens. The connection's token never leaves the
// server.
const PRIVATE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE });

const REFUSED = {
  "not-connected": [409, "Connect Instagram first."],
  "in-use": [409, "This Instagram account already sends replies for another store."],
  refused: [502, "Instagram didn't accept that. Connect it again, then turn replies on."],
} as const;

export const Route = createFileRoute("/api/store/instagram")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const auth = await requireOwnStore(request);
        if (!auth.ok) return auth.response;
        try {
          return json(await replySettings(auth.value.storeId));
        } catch (err) {
          console.error("instagram settings GET failed", err);
          return json({ error: "Couldn't load your Instagram settings." }, 500);
        }
      },
      PUT: async ({ request }: { request: Request }) => {
        const auth = await requireOwnStore(request);
        if (!auth.ok) return auth.response;
        const body = (await request.json().catch(() => null)) as {
          enabled?: unknown;
          keywords?: unknown;
          opening?: unknown;
        } | null;
        const keywords = cleanKeywords(body?.keywords);
        if (typeof body?.enabled !== "boolean" || !keywords || typeof body.opening !== "string") {
          return json({ error: "Bad request" }, 400);
        }
        if (keywords.length === 0) return json({ error: "Keep at least one word." }, 400);
        const opening = [...body.opening.trim()].slice(0, MAX_OPENING_LENGTH).join("");
        const { storeId } = auth.value;
        try {
          const result = await saveReplySettings(storeId, {
            enabled: body.enabled,
            keywords,
            opening: opening || DEFAULT_OPENING,
          });
          if (result !== "saved") {
            const [status, error] = REFUSED[result];
            return json({ error }, status);
          }
          return json(await replySettings(storeId));
        } catch (err) {
          console.error("instagram settings PUT failed", err);
          return json({ error: "Couldn't save that. Try again." }, 500);
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { commentsIn } from "@/lib/instagram-replies";
import { answerComments, verifyMetaSignature } from "@/lib/instagram-replies.server";

/**
 * Instagram webhook endpoint. GET answers Meta's verification handshake; POST
 * carries comments on the posts of sellers who turned auto-replies on
 * (lib/instagram-replies.server.ts).
 *
 * The body is only trusted after its signature checks out against our app
 * secret. Anything but a 200 makes Meta deliver it again for up to 36 hours,
 * so that is kept for a problem that may pass.
 */
export const Route = createFileRoute("/api/instagram/webhook")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const url = new URL(request.url);
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge");
        const expected = process.env.IG_WEBHOOK_VERIFY_TOKEN;

        if (mode === "subscribe" && expected && token === expected && challenge) {
          return new Response(challenge, {
            status: 200,
            headers: { "Content-Type": "text/plain" },
          });
        }
        return new Response("Forbidden", { status: 403 });
      },
      POST: async ({ request }: { request: Request }) => {
        const raw = await request.text();
        const signature = request.headers.get("x-hub-signature-256");
        if (!verifyMetaSignature(raw, signature, process.env.IG_APP_SECRET ?? "")) {
          return new Response("Invalid signature", { status: 401 });
        }
        let payload: unknown;
        try {
          payload = JSON.parse(raw);
        } catch {
          return new Response("Bad payload", { status: 400 });
        }
        const done = await answerComments(commentsIn(payload));
        return done
          ? new Response("OK", { status: 200 })
          : new Response("Try again", { status: 503 });
      },
    },
  },
});

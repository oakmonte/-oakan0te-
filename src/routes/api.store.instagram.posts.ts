import { createFileRoute } from "@tanstack/react-router";
import { MAX_POST_PRODUCTS } from "@/lib/instagram-replies";
import { instagramPosts, setPostProducts } from "@/lib/instagram-replies.server";
import { requireOwnStore } from "@/lib/server-auth";

// The caller's own Instagram posts (GET, ?after= for older ones) and the
// products a comment on one is answered with (PUT).
const PRIVATE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/api/store/instagram/posts")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const auth = await requireOwnStore(request);
        if (!auth.ok) return auth.response;
        const after = new URL(request.url).searchParams.get("after");
        if (after && !/^[\w=-]{1,400}$/.test(after)) return json({ error: "Bad request" }, 400);
        try {
          const page = await instagramPosts(auth.value.storeId, after);
          return page ? json(page) : json({ error: "Connect Instagram first." }, 409);
        } catch (err) {
          console.error("instagram posts GET failed", err);
          return json({ error: "Couldn't load your Instagram posts." }, 502);
        }
      },
      PUT: async ({ request }: { request: Request }) => {
        const auth = await requireOwnStore(request);
        if (!auth.ok) return auth.response;
        const body = (await request.json().catch(() => null)) as {
          postId?: unknown;
          productIds?: unknown;
        } | null;
        const { postId, productIds } = body ?? {};
        if (
          typeof postId !== "string" ||
          !/^\d{5,40}$/.test(postId) ||
          !Array.isArray(productIds) ||
          productIds.length > MAX_POST_PRODUCTS ||
          !productIds.every((p): p is string => typeof p === "string" && UUID.test(p))
        ) {
          return json({ error: "Bad request" }, 400);
        }
        try {
          return (await setPostProducts(auth.value.storeId, postId, productIds))
            ? json({ ok: true })
            : json({ error: "Product not found" }, 404);
        } catch (err) {
          console.error("instagram posts PUT failed", err);
          return json({ error: "Couldn't save that. Try again." }, 500);
        }
      },
    },
  },
});

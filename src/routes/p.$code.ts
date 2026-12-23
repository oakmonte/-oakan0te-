import { createFileRoute } from "@tanstack/react-router";
import { followShortLink } from "@/lib/short-link.server";

// A product's short link: its page on the store.
export const Route = createFileRoute("/p/$code")({
  server: {
    handlers: {
      GET: ({ params, request }: { params: { code: string }; request: Request }) =>
        followShortLink(request, params.code, "p"),
    },
  },
});

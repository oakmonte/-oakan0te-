import { createFileRoute } from "@tanstack/react-router";
import { followShortLink } from "@/lib/short-link.server";

// A product's short link: straight to paying for it.
export const Route = createFileRoute("/buy/$code")({
  server: {
    handlers: {
      GET: ({ params, request }: { params: { code: string }; request: Request }) =>
        followShortLink(request, params.code, "buy"),
    },
  },
});

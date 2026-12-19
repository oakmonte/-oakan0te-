import { createFileRoute } from "@tanstack/react-router";
import { ORIGIN } from "@/lib/seo";

// Public guides and storefronts are crawlable. Named bots need the same rules
// as the wildcard group because a specific robots.txt group takes precedence.
const RULES = `Allow: /
Disallow: /api/
Disallow: /store$
Disallow: /store/
Disallow: /staff
Disallow: /checkout/
Disallow: /orders$
Disallow: /order/
Disallow: /create
Disallow: /settings
Disallow: /messages
Disallow: /cart
Disallow: /auth/
Disallow: /relay/
`;

const BODY = `User-agent: *
${RULES}
User-agent: GPTBot
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: ClaudeBot
User-agent: PerplexityBot
User-agent: Google-Extended
${RULES}
Sitemap: ${ORIGIN}/sitemap.xml
`;

export const Route = createFileRoute("/robots.txt")({
  server: {
    handlers: {
      GET: () =>
        new Response(BODY, {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        }),
    },
  },
});

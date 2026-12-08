import { createFileRoute } from "@tanstack/react-router";
import { isOwnHost, storeForDomain } from "@/lib/custom-domains.server";

// Whether a host is a seller's own domain (amaka.com), so auth/callback may
// send a store shopper's Google/Apple sign-in back to it (oauth-shared.ts).
// Public: it says only whether a domain is a store, which visiting it says too.
export const Route = createFileRoute("/api/buyer/return-host")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const host = (new URL(request.url).searchParams.get("host") ?? "").toLowerCase();
        const ok =
          /^[a-z0-9.-]{1,253}$/.test(host) &&
          !isOwnHost(host) &&
          (await storeForDomain(host).catch(() => null)) !== null;
        return Response.json({ ok }, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});

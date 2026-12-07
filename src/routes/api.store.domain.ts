import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { untypedTable } from "@/lib/integrations/my-supabase/untyped";
import { requireStoreOwner } from "@/lib/server-auth";
import {
  addDomain,
  customDomainsReady,
  domainStatus,
  normalizeDomain,
  removeDomain,
} from "@/lib/custom-domains.server";

// Store -> Domain in the dashboard: connect the seller's own domain, see
// whether it's live (and which DNS records to add until it is), or remove it.
// ?storeId= / body.storeId is checked against the caller's own stores.
const PRIVATE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE });

async function currentDomain(storeId: string): Promise<string | null> {
  const { data } = await untypedTable(supabaseAdmin, "stores")
    .select("custom_domain")
    .eq("id", storeId)
    .maybeSingle();
  return (data as { custom_domain: string | null } | null)?.custom_domain ?? null;
}

async function setDomain(storeId: string, domain: string | null) {
  return untypedTable(supabaseAdmin, "stores").update({ custom_domain: domain }).eq("id", storeId);
}

export const Route = createFileRoute("/api/store/domain")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const storeId = new URL(request.url).searchParams.get("storeId");
        const auth = await requireStoreOwner(request, storeId);
        if (!auth.ok) return auth.response;
        const domain = await currentDomain(auth.value.storeId);
        if (!domain) return json({ ready: customDomainsReady(), domain: null });
        if (!customDomainsReady()) return json({ ready: false, domain, status: null });
        try {
          return json({ ready: true, domain, status: await domainStatus(domain) });
        } catch (err) {
          console.error("domain status failed", err);
          return json({ ready: true, domain, status: null });
        }
      },

      POST: async ({ request }: { request: Request }) => {
        const body = (await request.json().catch(() => null)) as {
          storeId?: unknown;
          domain?: unknown;
        } | null;
        const storeId = typeof body?.storeId === "string" ? body.storeId : null;
        const auth = await requireStoreOwner(request, storeId);
        if (!auth.ok) return auth.response;
        if (!customDomainsReady()) {
          return json({ error: "Custom domains aren't switched on yet." }, 503);
        }

        const domain = normalizeDomain(typeof body?.domain === "string" ? body.domain : "");
        if (!domain) return json({ error: "Enter a domain like amaka.com." }, 400);

        const { data: taken } = await untypedTable(supabaseAdmin, "stores")
          .select("id")
          .eq("custom_domain", domain)
          .neq("id", auth.value.storeId)
          .maybeSingle();
        if (taken) return json({ error: "Another store uses that domain." }, 409);

        const previous = await currentDomain(auth.value.storeId);
        const added = await addDomain(domain);
        if (!added.ok) return json({ error: added.error }, 400);

        const { error } = await setDomain(auth.value.storeId, domain);
        if (error) {
          console.error("save custom domain failed", error);
          await removeDomain(domain);
          return json({ error: "Couldn't save the domain." }, 500);
        }
        if (previous && previous !== domain) await removeDomain(previous);
        return json({ domain, status: await domainStatus(domain).catch(() => null) });
      },

      DELETE: async ({ request }: { request: Request }) => {
        const storeId = new URL(request.url).searchParams.get("storeId");
        const auth = await requireStoreOwner(request, storeId);
        if (!auth.ok) return auth.response;
        const domain = await currentDomain(auth.value.storeId);
        if (domain) {
          if (customDomainsReady()) await removeDomain(domain);
          const { error } = await setDomain(auth.value.storeId, null);
          if (error) return json({ error: "Couldn't remove the domain." }, 500);
        }
        return json({ domain: null });
      },
    },
  },
});

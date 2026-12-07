// A seller's own domain (amaka.com) for their store: added to the Vercel
// project through Vercel's API, then the seller points their DNS at Vercel and
// Vercel issues the HTTPS certificate on its own. Server-only: it uses
// VERCEL_TOKEN (a Vercel access token, set in the project's environment).
//
// Which store a custom domain shows is decided in server.ts (storeForDomain
// below); stores.custom_domain is set only by api.store.domain.ts.

import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { untypedTable } from "@/lib/integrations/my-supabase/untyped";
import { ROOT_DOMAIN } from "@/lib/store-host";

const API = "https://api.vercel.com";
const PROJECT = () => process.env.VERCEL_PROJECT_ID || "oakmonte";
const TEAM = () => process.env.VERCEL_TEAM_ID || "team_lu1EnCdIw0VSpiyLoUxciFA6";

export function customDomainsReady(): boolean {
  return !!process.env.VERCEL_TOKEN;
}

/** "https://www.Amaka.com/shop" -> "www.amaka.com"; null if it isn't a
 *  domain a seller can connect (ours, Vercel's, an IP, nonsense). */
export function normalizeDomain(input: string): string | null {
  const host = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  if (host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) {
    return null;
  }
  if (isOwnHost(host)) return null;
  return host;
}

/** Hosts that are Oakmonte's own, never a store's custom domain. */
export function isOwnHost(host: string): boolean {
  return (
    host === ROOT_DOMAIN ||
    host.endsWith(`.${ROOT_DOMAIN}`) ||
    host.endsWith(".vercel.app") ||
    host.endsWith(".oakmonte.app") ||
    host === "oakmonte.app" ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    /^[\d.]+$/.test(host)
  );
}

async function vercel(path: string, init: RequestInit = {}) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${API}${path}${sep}teamId=${encodeURIComponent(TEAM())}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.VERCEL_TOKEN}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, body };
}

export type DnsRecord = { type: string; name: string; value: string };

export type DomainStatus = {
  domain: string;
  /** DNS points at Vercel and the domain is verified: the store is live there. */
  connected: boolean;
  /** What the seller must add at their registrar (empty once connected). */
  records: DnsRecord[];
};

/** Adds the domain to the Vercel project. Already on it (a retry) is fine. */
export async function addDomain(
  domain: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await vercel(`/v10/projects/${encodeURIComponent(PROJECT())}/domains`, {
    method: "POST",
    body: JSON.stringify({ name: domain }),
  });
  if (res.ok) return { ok: true };
  const err = res.body.error as { code?: string; message?: string } | undefined;
  if (err?.code === "domain_already_in_use" || err?.code === "domain_already_exists") {
    // On this project already (a retry): fine. On someone else's: not ours.
    const mine = await vercel(
      `/v9/projects/${encodeURIComponent(PROJECT())}/domains/${encodeURIComponent(domain)}`,
    );
    if (mine.ok) return { ok: true };
    return { ok: false, error: "That domain is connected to another site already." };
  }
  console.error("vercel add domain failed", res.status, err);
  return { ok: false, error: err?.message || "Couldn't add that domain." };
}

export async function removeDomain(domain: string): Promise<void> {
  const res = await vercel(
    `/v9/projects/${encodeURIComponent(PROJECT())}/domains/${encodeURIComponent(domain)}`,
    { method: "DELETE" },
  );
  if (!res.ok && res.status !== 404)
    console.error("vercel remove domain failed", res.status, res.body);
}

/** Whether the domain is live yet, and if not, the records to add. */
export async function domainStatus(domain: string): Promise<DomainStatus> {
  const name = encodeURIComponent(domain);
  const [project, config] = await Promise.all([
    vercel(`/v9/projects/${encodeURIComponent(PROJECT())}/domains/${name}`),
    vercel(`/v6/domains/${name}/config`),
  ]);
  const verified = project.body.verified === true;
  const misconfigured = config.body.misconfigured !== false;
  const records: DnsRecord[] = [];
  // amaka.com.ng's apex is amaka.com.ng, not com.ng: Vercel knows.
  const apexName = typeof project.body.apexName === "string" ? project.body.apexName : domain;

  // A domain another Vercel account used first needs a TXT proving it's theirs.
  const verification = (project.body.verification ?? []) as {
    type: string;
    domain: string;
    value: string;
  }[];
  for (const v of verification) {
    records.push({ type: v.type, name: hostLabel(v.domain, apexName), value: v.value });
  }

  if (misconfigured) {
    if (domain === apexName) {
      const ips = config.body.recommendedIPv4 as { rank: number; value: string[] }[] | undefined;
      const ip = ips?.sort((a, b) => a.rank - b.rank)[0]?.value[0] ?? "76.76.21.21";
      records.push({ type: "A", name: "@", value: ip });
    } else {
      const cnames = config.body.recommendedCNAME as { rank: number; value: string }[] | undefined;
      const target = cnames?.sort((a, b) => a.rank - b.rank)[0]?.value ?? "cname.vercel-dns.com";
      records.push({
        type: "CNAME",
        name: hostLabel(domain, apexName),
        value: target.replace(/\.$/, ""),
      });
    }
  }

  return { domain, connected: verified && !misconfigured, records };
}

/** "_vercel.amaka.com" on amaka.com -> "_vercel" (what a registrar asks for). */
function hostLabel(full: string, apex: string): string {
  if (full === apex) return "@";
  return full.endsWith(`.${apex}`) ? full.slice(0, -(apex.length + 1)) : full;
}

// --- Which store a custom domain shows (server.ts, every request on one) ----

const cache = new Map<string, { handle: string | null; at: number }>();
const TTL = 60_000;

export async function storeForDomain(host: string): Promise<string | null> {
  const hit = cache.get(host);
  if (hit && Date.now() - hit.at < TTL) return hit.handle;
  const { data } = await untypedTable(supabaseAdmin, "stores")
    .select("store_username")
    .eq("custom_domain", host)
    .maybeSingle();
  const handle = (data as { store_username: string | null } | null)?.store_username ?? null;
  cache.set(host, { handle, at: Date.now() });
  return handle;
}

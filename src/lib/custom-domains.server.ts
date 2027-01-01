// A seller's own domain (amaka.com) for their store: added to the Vercel
// project through Vercel's API, then the seller points their DNS at Vercel and
// Vercel issues the HTTPS certificate on its own. Server-only: it uses
// VERCEL_TOKEN (a Vercel access token, set in the project's environment).
//
// Which store a custom domain shows is decided in server.ts (storeForDomain
// below); stores.custom_domain is set only by api.store.domain.ts.
//
// Ownership: saving a domain proves nothing (anyone can type amaka.com), so a
// domain only shows a store once its DNS carries that store's TXT record
// (_oakmonte.<domain> = oakmonte-verify=<token>). Only whoever controls the
// domain's DNS can add it. Until then another store may take the domain over
// (api.store.domain.ts), so a seller can't squat a brand's name.

import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { ROOT_DOMAIN, storeFromHost } from "@/lib/store-host";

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

const VERIFY_LABEL = "_oakmonte";

/** The TXT value that proves a store controls a domain. Derived from the
 *  store id, so it needs no storage; it doesn't need to be secret, because
 *  only the domain's owner can publish it. */
async function verifyValue(storeId: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`oakmonte-domain:${storeId}`),
  );
  const hex = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
  return `oakmonte-verify=${hex.slice(0, 32)}`;
}

/** The TXT records at a name, through DNS over HTTPS (Cloudflare). Empty on
 *  any failure: unverified is the safe answer. */
async function txtRecords(name: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`,
      { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(3000) },
    );
    if (!res.ok) return [];
    const body = (await res.json()) as { Answer?: { type: number; data: string }[] };
    return (body.Answer ?? [])
      .filter((a) => a.type === 16)
      .map((a) => a.data.replace(/"\s*"/g, "").replace(/^"|"$/g, ""));
  } catch {
    return [];
  }
}

/** Whether `domain`'s DNS carries `storeId`'s TXT record. */
export async function ownsDomain(domain: string, storeId: string): Promise<boolean> {
  const want = await verifyValue(storeId);
  return (await txtRecords(`${VERIFY_LABEL}.${domain}`)).includes(want);
}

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
export async function domainStatus(
  domain: string,
  storeId: string,
  signal?: AbortSignal,
): Promise<DomainStatus> {
  const name = encodeURIComponent(domain);
  const [project, config, owned] = await Promise.all([
    vercel(`/v9/projects/${encodeURIComponent(PROJECT())}/domains/${name}`, { signal }),
    vercel(`/v6/domains/${name}/config`, { signal }),
    ownsDomain(domain, storeId),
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

  // This store's proof that it controls the domain (see the top of the file).
  if (!owned) {
    records.push({
      type: "TXT",
      name: hostLabel(`${VERIFY_LABEL}.${domain}`, apexName),
      value: await verifyValue(storeId),
    });
  }

  return { domain, connected: verified && !misconfigured && owned, records };
}

/** "_vercel.amaka.com" on amaka.com -> "_vercel" (what a registrar asks for). */
function hostLabel(full: string, apex: string): string {
  if (full === apex) return "@";
  return full.endsWith(`.${apex}`) ? full.slice(0, -(apex.length + 1)) : full;
}

const TTL = 60_000;

const connectedDomains = new Map<string, { connected: Promise<boolean>; at: number }>();
const CONNECTED_DOMAIN_CACHE_LIMIT = 1000;

/** The SEO address is independent of the incoming host and of the sharing flag.
 * A domain saved before its DNS is ready must not become the canonical. */
export async function storeCanonicalUrl(store: {
  id: string;
  store_username: string;
  custom_domain: string | null;
}): Promise<string> {
  const host = `${store.store_username}.${ROOT_DOMAIN}`;
  // Some old or reserved handles cannot be served by the wildcard route.
  const fallback =
    storeFromHost(host) === store.store_username
      ? `https://${host}/`
      : `https://${ROOT_DOMAIN}/shop/${encodeURIComponent(store.store_username)}`;
  const domain = store.custom_domain;
  if (!domain || normalizeDomain(domain) !== domain || !customDomainsReady()) return fallback;

  const key = `${store.id}:${domain}`;
  const hit = connectedDomains.get(key);
  if (hit && Date.now() - hit.at < TTL)
    return (await hit.connected) ? `https://${domain}/` : fallback;

  const connected = domainStatus(domain, store.id, AbortSignal.timeout(3000))
    .then((status) => status.connected)
    .catch(() => false);
  if (connectedDomains.size >= CONNECTED_DOMAIN_CACHE_LIMIT) {
    const oldest = connectedDomains.keys().next().value;
    if (oldest !== undefined) connectedDomains.delete(oldest);
  }
  connectedDomains.set(key, { connected, at: Date.now() });
  return (await connected) ? `https://${domain}/` : fallback;
}

// --- Which store a custom domain shows (server.ts, every request on one) ----

const cache = new Map<string, { handle: string | null; at: number }>();

export async function storeForDomain(host: string): Promise<string | null> {
  const hit = cache.get(host);
  if (hit && Date.now() - hit.at < TTL) return hit.handle;
  const { data } = await supabaseAdmin
    .from("stores")
    .select("id, store_username")
    .eq("custom_domain", host)
    .maybeSingle();
  const row = data as { id: string; store_username: string | null } | null;
  // Only the store that proved it controls the domain is shown on it.
  const handle =
    row?.store_username && (await ownsDomain(host, row.id)) ? row.store_username : null;
  cache.set(host, { handle, at: Date.now() });
  return handle;
}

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

/** A resolver failure is distinct from a successful answer with no TXT proof. */
async function txtRecords(name: string, signal: AbortSignal): Promise<string[]> {
  const res = await fetch(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`,
    { headers: { accept: "application/dns-json" }, signal },
  );
  if (!res.ok) throw new Error("Could not look up domain ownership");
  const body = (await res.json()) as { Status?: number; Answer?: { type: number; data: string }[] };
  if (body.Status === 3) return []; // NXDOMAIN
  if (body.Status !== 0) throw new Error("DNS could not resolve domain ownership");
  return (body.Answer ?? [])
    .filter((answer) => answer.type === 16)
    .map((answer) => answer.data.replace(/"\s*"/g, "").replace(/^"|"$/g, ""));
}

async function hasDomainProof(
  domain: string,
  storeId: string,
  signal: AbortSignal,
): Promise<boolean> {
  const [proof, records] = await Promise.all([
    verifyValue(storeId),
    txtRecords(`${VERIFY_LABEL}.${domain}`, signal),
  ]);
  return records.includes(proof);
}

/** Whether the DNS currently proves ownership, for the seller's domain setup. */
export function ownsDomain(domain: string, storeId: string): Promise<boolean> {
  return hasDomainProof(domain, storeId, AbortSignal.timeout(3000)).catch(() => false);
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
export async function domainStatus(domain: string, storeId: string): Promise<DomainStatus> {
  const [[project, config], owned] = await Promise.all([
    readVercelDomain(domain),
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
const RETRY_DELAY = 5_000;
const CACHE_LIMIT = 1000;

function wwwCounterpart(host: string): string {
  return host.startsWith("www.") ? host.slice(4) : `www.${host}`;
}

async function domainStore(host: string, signal = AbortSignal.timeout(3000)) {
  const { data, error } = await supabaseAdmin
    .from("stores")
    .select("id, store_username")
    .eq("custom_domain", host)
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw error;
  return data;
}

function readVercelDomain(domain: string, signal?: AbortSignal) {
  const name = encodeURIComponent(domain);
  return Promise.all([
    vercel(`/v9/projects/${encodeURIComponent(PROJECT())}/domains/${name}`, { signal }),
    vercel(`/v6/domains/${name}/config`, { signal }),
  ]);
}

async function projectDomain(host: string, signal: AbortSignal) {
  const [project, config] = await readVercelDomain(host, signal);
  for (const response of [project, config]) {
    if (!response.ok && response.status !== 404 && response.status !== 410) {
      throw new Error("Could not verify the Vercel domain");
    }
  }
  if (!project.ok || !config.ok) return null;
  const { verified, redirect } = project.body;
  const { misconfigured } = config.body;
  if (typeof verified !== "boolean" || typeof misconfigured !== "boolean") {
    throw new Error("Vercel returned incomplete domain information");
  }
  return verified && !misconfigured ? { redirect } : null;
}

async function connectedHost(domain: string, storeId: string): Promise<string | null> {
  const signal = AbortSignal.timeout(3000);
  const [project, owned] = await Promise.all([
    projectDomain(domain, signal),
    hasDomainProof(domain, storeId, signal),
  ]);
  if (!project || !owned) return null;
  if (project.redirect == null) return domain;

  // The app can serve the apex and its www counterpart for the same store.
  // Verify the target on this project, and stop at a redirect or another store.
  const target = wwwCounterpart(domain);
  if (project.redirect !== target || normalizeDomain(target) !== target) return null;
  const destination = await projectDomain(target, signal);
  if (!destination || destination.redirect != null) return null;
  const other = await domainStore(target, signal);
  if (other && other.id !== storeId && (await hasDomainProof(target, other.id, signal)))
    return null;
  return target;
}

type DomainCheck = {
  host?: string | null;
  retryAt: number;
  pending?: Promise<void>;
};
const checkedDomains = new Map<string, DomainCheck>();

async function checkConnectedDomain(domain: string, storeId: string): Promise<DomainCheck> {
  const key = `${storeId}:${domain}`;
  let check = checkedDomains.get(key);
  if (!check) {
    if (checkedDomains.size >= CACHE_LIMIT) {
      const oldest = checkedDomains.keys().next().value;
      if (oldest !== undefined) checkedDomains.delete(oldest);
    }
    check = { retryAt: 0 };
    checkedDomains.set(key, check);
  }
  const entry = check;
  if (!entry.pending && Date.now() >= entry.retryAt) {
    entry.pending = connectedHost(domain, storeId)
      .then((host) => {
        entry.host = host;
        entry.retryAt = Date.now() + TTL;
      })
      .catch(() => {
        // Keep the last confirmed answer and retry soon. An error is never a negative answer.
        entry.retryAt = Date.now() + RETRY_DELAY;
      })
      .finally(() => {
        entry.pending = undefined;
      });
  }
  await entry.pending;
  return entry;
}

/** The SEO address is independent of the incoming host and of the sharing flag. */
export async function storeCanonicalAddress(store: {
  id: string;
  store_username: string;
  custom_domain: string | null;
}): Promise<{ url: string; cacheable: boolean }> {
  const host = `${store.store_username}.${ROOT_DOMAIN}`;
  // Some old or reserved handles cannot be served by the wildcard route.
  const fallback =
    storeFromHost(host) === store.store_username
      ? `https://${host}/`
      : `https://${ROOT_DOMAIN}/shop/${encodeURIComponent(store.store_username)}`;
  const domain = store.custom_domain;
  if (!domain || normalizeDomain(domain) !== domain || !customDomainsReady()) {
    return { url: fallback, cacheable: true };
  }
  const { host: resolved } = await checkConnectedDomain(domain, store.id);
  return { url: resolved ? `https://${resolved}/` : fallback, cacheable: resolved !== undefined };
}

// The canonical redirect target must render the same store when it is visited directly.
const cache = new Map<string, { handle: string | null; at: number }>();

export async function storeForDomain(host: string): Promise<string | null> {
  const hit = cache.get(host);
  if (hit && Date.now() - hit.at < TTL) return hit.handle;
  try {
    const direct = await domainStore(host);
    let handle: string | null = null;
    if (
      direct?.store_username &&
      (await hasDomainProof(host, direct.id, AbortSignal.timeout(3000)))
    ) {
      handle = direct.store_username;
    } else if (customDomainsReady() && normalizeDomain(host) === host) {
      const alias = wwwCounterpart(host);
      if (normalizeDomain(alias) === alias) {
        const store = await domainStore(alias);
        if (store?.store_username) {
          const check = await checkConnectedDomain(alias, store.id);
          if (check.host === undefined) return hit?.handle ?? null;
          if (check.host === host) handle = store.store_username;
        }
      }
    }
    cache.set(host, { handle, at: Date.now() });
    return handle;
  } catch {
    return hit?.handle ?? null;
  }
}

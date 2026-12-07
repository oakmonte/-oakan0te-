import { PERIOD_DAYS, periodWindows, type PeriodDays, type Visitors } from "@/lib/growth-insights";

// Reads numbers back out of PostHog for the seller's own pages (Growth's
// Visitors), through PostHog's query API. Server-only: the personal API key
// can read every event in the project, every store's.
//
// Needs POSTHOG_PERSONAL_API_KEY (scope: Query Read) and POSTHOG_PROJECT_ID.
// Without them, or when PostHog is slow or down, callers get null and the
// page simply leaves Visitors out.

const TIMEOUT_MS = 6000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function region(): "us" | "eu" {
  const r =
    process.env.POSTHOG_REGION ??
    process.env.VITE_PUBLIC_POSTHOG_REGION ??
    (import.meta.env.VITE_PUBLIC_POSTHOG_REGION as string | undefined);
  return r === "eu" ? "eu" : "us";
}

const secs = (ms: number) => Math.floor(ms / 1000);

/** People who opened this store's website (storefront_viewed, which the
 *  page doesn't send for the owner), per Growth period and the one before. */
export async function storefrontVisitors(storeId: string, now: Date): Promise<Visitors | null> {
  const key = process.env.POSTHOG_PERSONAL_API_KEY;
  const project = process.env.POSTHOG_PROJECT_ID;
  // The id goes into the query text, so it must be exactly a uuid. It
  // always is (checked against the caller's own stores before this runs);
  // this is the belt to that brace.
  if (!key || !project || !/^\d+$/.test(project) || !UUID.test(storeId)) return null;

  const windows = PERIOD_DAYS.flatMap((d) => {
    const w = periodWindows(d, now);
    return [w.current, w.previous];
  });
  const earliest = Math.min(...windows.map((w) => w.start));
  const latest = Math.max(...windows.map((w) => w.end));
  const columns = windows.map(
    (w) =>
      `uniqIf(person_id, timestamp >= fromUnixTimestamp(${secs(w.start)}) AND timestamp < fromUnixTimestamp(${secs(w.end)}))`,
  );
  const query = `SELECT ${columns.join(", ")} FROM events WHERE event = 'storefront_viewed' AND properties.store_id = '${storeId}' AND timestamp >= fromUnixTimestamp(${secs(earliest)}) AND timestamp < fromUnixTimestamp(${secs(latest) + 1})`;

  try {
    const res = await fetch(`https://${region()}.posthog.com/api/projects/${project}/query/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: { kind: "HogQLQuery", query }, name: "growth visitors" }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn("posthog visitors query failed", res.status);
      return null;
    }
    const body = (await res.json()) as { results?: unknown[][] };
    const row = body.results?.[0];
    if (!row || row.length !== windows.length) return null;
    const n = row.map((v) => Number(v) || 0);
    const out = {} as Visitors;
    PERIOD_DAYS.forEach((d: PeriodDays, i) => {
      out[d] = { current: n[i * 2], previous: n[i * 2 + 1] };
    });
    return out;
  } catch (err) {
    console.warn("posthog visitors query failed", err);
    return null;
  }
}

import {
  PERIOD_DAYS,
  periodWindows,
  type CheckoutCounts,
  type PeriodDays,
  type Visitors,
} from "@/lib/growth-insights";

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

/** Runs one HogQL query and gives back its first row as numbers, or null when
 *  PostHog isn't set up, is slow, or answers something unexpected. */
async function firstRow(query: string, name: string, columns: number): Promise<number[] | null> {
  const key = process.env.POSTHOG_PERSONAL_API_KEY;
  const project = process.env.POSTHOG_PROJECT_ID;
  if (!key || !project || !/^\d+$/.test(project)) return null;
  try {
    const res = await fetch(`https://${region()}.posthog.com/api/projects/${project}/query/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: { kind: "HogQLQuery", query }, name }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`posthog ${name} query failed`, res.status);
      return null;
    }
    const body = (await res.json()) as { results?: unknown[][] };
    const row = body.results?.[0];
    if (!row || row.length !== columns) return null;
    return row.map((v) => Number(v) || 0);
  } catch (err) {
    console.warn(`posthog ${name} query failed`, err);
    return null;
  }
}

const between = (w: { start: number; end: number }) =>
  `timestamp >= fromUnixTimestamp(${secs(w.start)}) AND timestamp < fromUnixTimestamp(${secs(w.end)})`;

/** People who opened this store's website (storefront_viewed, which the
 *  page doesn't send for the owner), per Growth period and the one before. */
export async function storefrontVisitors(storeId: string, now: Date): Promise<Visitors | null> {
  // The id goes into the query text, so it must be exactly a uuid. It
  // always is (checked against the caller's own stores before this runs);
  // this is the belt to that brace.
  if (!UUID.test(storeId)) return null;

  const windows = PERIOD_DAYS.flatMap((d) => {
    const w = periodWindows(d, now);
    return [w.current, w.previous];
  });
  const earliest = Math.min(...windows.map((w) => w.start));
  const latest = Math.max(...windows.map((w) => w.end));
  const columns = windows.map((w) => `uniqIf(person_id, ${between(w)})`);
  const query = `SELECT ${columns.join(", ")} FROM events WHERE event = 'storefront_viewed' AND properties.store_id = '${storeId}' AND timestamp >= fromUnixTimestamp(${secs(earliest)}) AND timestamp < fromUnixTimestamp(${secs(latest) + 1})`;

  const n = await firstRow(query, "growth visitors", windows.length);
  if (!n) return null;
  const out = {} as Visitors;
  PERIOD_DAYS.forEach((d: PeriodDays, i) => {
    out[d] = { current: n[i * 2], previous: n[i * 2 + 1] };
  });
  return out;
}

/** Per Growth period: people who opened this store's checkout
 *  (checkout_started), and how many of them never tapped Pay in that period
 *  (no order_placed) -- the ones who left before giving a name or number.
 *  The owner trying their own checkout is left out. Both events carry
 *  store_id only since 2026-12-08, so earlier checkouts aren't counted. */
export async function checkoutCounts(
  storeId: string,
  ownerId: string,
  now: Date,
): Promise<CheckoutCounts | null> {
  if (!UUID.test(storeId) || !UUID.test(ownerId)) return null;

  const windows = PERIOD_DAYS.map((d) => periodWindows(d, now).current);
  const earliest = Math.min(...windows.map((w) => w.start));
  const latest = Math.max(...windows.map((w) => w.end));
  const flags = windows.flatMap((w, i) => [
    `countIf(event = 'checkout_started' AND ${between(w)}) > 0 AS opened${i}`,
    `countIf(event = 'order_placed' AND ${between(w)}) > 0 AS paid${i}`,
  ]);
  const columns = windows.flatMap((_, i) => [
    `countIf(opened${i})`,
    `countIf(opened${i} AND NOT paid${i})`,
  ]);
  const query = `SELECT ${columns.join(", ")} FROM (SELECT person_id, ${flags.join(", ")} FROM events WHERE event IN ('checkout_started', 'order_placed') AND properties.store_id = '${storeId}' AND distinct_id != '${ownerId}' AND timestamp >= fromUnixTimestamp(${secs(earliest)}) AND timestamp < fromUnixTimestamp(${secs(latest) + 1}) GROUP BY person_id)`;

  const n = await firstRow(query, "growth checkout", columns.length);
  if (!n) return null;
  const out = {} as CheckoutCounts;
  PERIOD_DAYS.forEach((d: PeriodDays, i) => {
    out[d] = { opened: n[i * 2], leftBeforePay: n[i * 2 + 1] };
  });
  return out;
}

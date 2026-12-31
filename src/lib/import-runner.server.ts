// Runs product imports (import_jobs) inside the app, in short bursts: a function
// on Vercel can't run for as long as a big catalogue takes. A burst imports
// products one at a time, saving its place on the job after each, and hands over
// to the next when its time is up. So a burst cut off anywhere costs at most the
// product it was on, and that one is picked up again by its source id.
//
// Three things start a burst: a new import, the end of the previous burst, and
// the import page asking how it's going (which rescues one whose burst died).

import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import type { Database, Json } from "@/lib/integrations/my-supabase/types";
import { runAfterResponse } from "@/lib/run-after-response.server";
import {
  HANDLERS,
  isBunnyStorageConfigured,
  newProgress,
  type Outcome,
  type ProgressState,
} from "./importer/index.js";

type Job = Database["public"]["Tables"]["import_jobs"]["Row"];

const BURST_MS = 40_000;
/** Progress is saved after every product, so silence this long means it died. */
const DEAD_AFTER_MS = 2 * 60_000;
const MAX_STALLS = 3;

const now = () => new Date().toISOString();
const deadline = () => new Date(Date.now() - DEAD_AFTER_MS).toISOString();

function isDead(job: Pick<Job, "status" | "heartbeat_at">) {
  return (
    job.status === "running" &&
    (!job.heartbeat_at || Date.parse(job.heartbeat_at) < Date.now() - DEAD_AFTER_MS)
  );
}

/** Whether a burst is needed: nobody is working on it. */
export function needsRunner(job: Pick<Job, "status" | "heartbeat_at">) {
  return job.status === "pending" || isDead(job);
}

function savedState(job: Pick<Job, "result">): Partial<ProgressState> {
  const saved = job.result as unknown as Partial<ProgressState> | null;
  return saved && Array.isArray(saved.done) ? saved : {};
}

/** One import at a time per store: two files naming the same product would each
 *  see it missing and add it twice. */
async function claim(jobId: string): Promise<(Job & { store_id: string }) | null> {
  const { data: job } = await supabaseAdmin
    .from("import_jobs")
    .select("*")
    .eq("id", jobId)
    .maybeSingle();
  if (!job?.store_id || !needsRunner(job)) return null;

  let update = supabaseAdmin
    .from("import_jobs")
    .update({ status: "running", heartbeat_at: now(), updated_at: now() })
    .eq("id", job.id)
    .eq("status", job.status);
  // Two rescuers can read the same dead job; only one still finds it silent.
  if (job.status === "running" && job.heartbeat_at) update = update.lt("heartbeat_at", deadline());
  const { data: claimed, error } = await update.select();
  if (error) throw new Error(`import claim: ${error.message}`);
  if (!claimed?.length) return null;

  const { data: others } = await supabaseAdmin
    .from("import_jobs")
    .select("id, status, heartbeat_at, created_at")
    .eq("store_id", job.store_id)
    .eq("status", "running")
    .neq("id", job.id);
  // Ties go to the older import, so two claimed together never both step back.
  const busy = (others ?? []).some(
    (other) => !isDead(other) && (other.created_at ?? "") <= (job.created_at ?? ""),
  );
  if (busy) {
    await supabaseAdmin.from("import_jobs").update({ status: "pending" }).eq("id", job.id);
    return null;
  }
  return { ...claimed[0], status: job.status, store_id: job.store_id };
}

async function finish(jobId: string, outcome: Outcome) {
  const { error } = await supabaseAdmin
    .from("import_jobs")
    .update({
      status: outcome.status,
      error: outcome.summary,
      result: outcome.result as Json,
      updated_at: now(),
    })
    .eq("id", jobId);
  if (error) throw new Error(`import finish: ${error.message}`);
}

/** Works on one import until it's done or time is up. "more" means carry on. */
export async function runBurst(
  jobId: string,
  { burstMs = BURST_MS } = {},
): Promise<"done" | "more" | "not-mine"> {
  // Without file storage (the test site) photos would be left pointing at the
  // seller's old site. Both sites share one database, so leave it for live.
  if (!isBunnyStorageConfigured()) return "not-mine";
  const stopAt = Date.now() + burstMs;
  const job = await claim(jobId);
  if (!job) return "not-mine";

  const progress = newProgress(savedState(job));
  const { state } = progress;
  const before = state.done.length;
  progress.outOfTime = () => Date.now() >= stopAt;
  progress.save = async (latest) => {
    latest.stalls = 0;
    const { error } = await supabaseAdmin
      .from("import_jobs")
      .update({ result: latest as unknown as Json, heartbeat_at: now() })
      .eq("id", job.id);
    if (error) console.error("import progress not saved", job.id, error.message);
  };

  // It died last time. Something in it may kill every run; don't try for ever.
  if (job.status === "running") {
    const stalls = (state.stalls ?? 0) + 1;
    if (stalls > MAX_STALLS) {
      await finish(job.id, {
        status: before > 0 ? "partial" : "failed",
        summary: `The import kept stopping after ${before} products. Import the file again to finish it.`,
        result: { ...state, done: undefined },
      });
      return "done";
    }
    state.stalls = stalls;
    await supabaseAdmin
      .from("import_jobs")
      .update({ result: state as unknown as Json })
      .eq("id", job.id);
  }

  let outcome: Outcome | null;
  try {
    const handler = HANDLERS[job.platform];
    if (!handler) throw new Error(`Can't import from "${job.platform}" yet.`);
    outcome = await handler(job, progress);
  } catch (err) {
    console.error("import failed", job.id, err);
    const summary = err instanceof Error ? err.message : "Unknown error";
    outcome = {
      status: before > 0 ? "partial" : "failed",
      summary,
      result: { ...state, done: undefined, stage: "handler" },
    };
  }

  if (outcome) {
    await finish(job.id, outcome);
    return "done";
  }
  await supabaseAdmin
    .from("import_jobs")
    .update({ status: "pending", heartbeat_at: now(), updated_at: now() })
    .eq("id", job.id);
  return "more";
}

/** The import after this one, of the same store. */
async function nextInLine(storeId: string) {
  const { data } = await supabaseAdmin
    .from("import_jobs")
    .select("id")
    .eq("store_id", storeId)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(1);
  return data?.[0]?.id ?? null;
}

/** Starts a burst behind the current request, and the next one after it. */
export function startImport(request: Request, job: { id: string; store_id: string | null }) {
  const storeId = job.store_id;
  if (!storeId || !isBunnyStorageConfigured()) return;
  runAfterResponse(
    (async () => {
      const outcome = await runBurst(job.id);
      if (outcome === "not-mine") return;
      const next = outcome === "more" ? job.id : await nextInLine(storeId);
      const secret = process.env.CRON_SECRET;
      // No secret, or the call fails: the import page starts the next burst.
      if (!next || !secret) return;
      await fetch(new URL("/api/import/run", request.url), {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: next }),
      });
    })(),
  );
}

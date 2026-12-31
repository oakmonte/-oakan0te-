// The shared tail of every import: persist the plan artifact, validate it,
// execute it, and turn the outcome into a job status.
//
// Extracted from csv/index.js when the Shopify and Bumpa API importers
// arrived. All three build a plan from a different source, but everything
// after that point must be identical — the plan-before-write discipline, the
// "reject before touching anything" gate, the per-product commit, and the
// succeeded/partial/failed vocabulary. Three copies of this would be three
// places for those to drift apart, and the drift would be invisible until a
// seller's catalogue was already wrong.

import { log } from "./logger.js";
import { STATUS } from "./jobs.js";
import { isBunnyStorageConfigured, putBuffer } from "../storage/bunny.js";
import { validatePlan } from "../csv/validate.js";
import { executePlan } from "../csv/execute.js";

/**
 * Keeps the plan next to the job so a surprising import can be read back later.
 * Best effort: losing it is no reason to fail an otherwise good import.
 */
export async function persistPlan(jobId, artifact) {
  if (!isBunnyStorageConfigured()) return { remoteUrl: null };
  try {
    const body = JSON.stringify(artifact, null, 2);
    return { remoteUrl: await putBuffer(`imports/${jobId}/plan.json`, body, "application/json") };
  } catch (err) {
    log.warn("Could not save the import plan", { jobId, error: err.message });
    return { remoteUrl: null };
  }
}

/** What has landed so far. Saved on the job after every product, so a later run
 *  carries on where this one stopped. */
export function newProgress(saved) {
  return {
    state: {
      done: [],
      created: 0,
      updated: 0,
      failed: 0,
      failures: [],
      warnings: [],
      planUrl: null,
      ...saved,
    },
    save: async () => {},
    outOfTime: () => false,
  };
}

/**
 * @param {object} job                   the import_jobs row
 * @param {object} plan                  { products, warnings, skippedRows? }
 * @param {object} options
 * @param {string} options.source        short label for logs and the result blob
 * @param {object} [options.artifact]    extra fields to store alongside the plan
 * @param {object} [options.result]      extra fields to merge into the job result
 * @param {object} [options.progress]    see newProgress; from import-runner.server.ts
 * @returns {Promise<{status: string, summary: string, result: object} | null>}
 *          null when time ran out: the job isn't finished, call again to carry on
 */
export async function runPlan(
  job,
  plan,
  { source, artifact = {}, result: extraResult = {}, progress = newProgress() } = {},
) {
  const { state } = progress;
  const jobLog = log.child({ jobId: job.id, storeId: job.store_id, platform: job.platform });

  const validation = validatePlan(plan, { storeId: job.store_id });

  const firstRun = state.done.length === 0;
  if (firstRun) {
    const saved = await persistPlan(job.id, {
      jobId: job.id,
      storeId: job.store_id,
      source,
      generatedAt: new Date().toISOString(),
      validation,
      plan,
      ...artifact,
    });
    state.planUrl = saved.remoteUrl;
  }
  state.productsPlanned = plan.products.length;
  jobLog.info("Import plan ready", {
    products: plan.products.length,
    alreadyDone: state.done.length,
  });

  // Nothing has been written at this point, and nothing will be if the plan is
  // bad. A rejected import that touched no rows is recoverable by fixing the
  // source; a half-applied one is an archaeology session.
  if (!validation.ok && firstRun) {
    const summary = validation.errors
      .slice(0, 5)
      .map((e) => `${e.handle ? `${e.handle}: ` : ""}${e.message}`)
      .join(" | ");
    return {
      status: STATUS.FAILED,
      summary: `Import rejected before writing anything — ${validation.errors.length} validation error(s). ${summary}`,
      result: {
        stage: "validate",
        source,
        productsPlanned: plan.products.length,
        errors: validation.errors.slice(0, 25),
        warnings: validation.warnings.slice(0, 25),
        planUrl: state.planUrl,
        ...extraResult,
      },
    };
  }

  const done = new Set(state.done);
  const { stoppedEarly } = await executePlan(plan, {
    isDone: (handle) => done.has(handle),
    outOfTime: progress.outOfTime,
    onProgress: async (outcome, warnings) => {
      state.done.push(outcome.handle);
      if (!outcome.ok) {
        state.failed += 1;
        if (state.failures.length < 25) state.failures.push(outcome);
      } else state[outcome.action] += 1;
      if (state.warnings.length < 50) state.warnings.push(...warnings);
      await progress.save(state);
    },
  });
  if (stoppedEarly) return null;

  // Some warnings are known before a row is written, others (a photo that
  // couldn't be fetched) only while importing. A seller needn't know which.
  const allWarnings = [...validation.warnings, ...state.warnings];

  const result = {
    stage: "execute",
    source,
    productsPlanned: plan.products.length,
    created: state.created,
    updated: state.updated,
    failed: state.failed,
    skippedRows: (plan.skippedRows ?? []).slice(0, 25),
    warnings: allWarnings.slice(0, 50),
    failures: state.failures,
    planUrl: state.planUrl,
    ...extraResult,
  };

  const warningNote = allWarnings.length
    ? ` ${allWarnings.length} warning(s) — see the plan artifact.`
    : "";
  const landed = state.created + state.updated;

  if (state.failed === 0) {
    return {
      status: STATUS.SUCCEEDED,
      summary: `Imported ${landed} products (${state.created} new, ${state.updated} updated).${warningNote}`,
      result,
    };
  }

  // Neither a success nor a failure: flattening "480 of 500" to one of those
  // loses exactly the information the seller needs.
  if (landed === 0) {
    return {
      status: STATUS.FAILED,
      summary: `All ${state.failed} products failed to import. First error: ${result.failures[0]?.error ?? "unknown"}`,
      result,
    };
  }

  return {
    status: STATUS.PARTIAL,
    summary: `Imported ${landed} of ${plan.products.length} products — ${state.failed} failed. First error: ${result.failures[0]?.error ?? "unknown"}.${warningNote}`,
    result,
  };
}

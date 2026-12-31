// Validate-and-report without writing anything.
//
// Two uses, both about seeing what an import WOULD do before it does it:
//
//   * a big catalogue's first Shopify run, where the mapping is worth checking
//     against the plan artifact before it becomes rows;
//   * the Bumpa API shape probe, where the field mapping is not yet known and
//     the point is to report the payload's own key names.
//
// Set metadata.dryRun = true on an import_jobs row to take this path.

import { STATUS } from "./jobs.js";
import { persistPlan } from "./run-plan.js";
import { validatePlan } from "../csv/validate.js";
import { log } from "./logger.js";

export async function runPlanDryRun(
  job,
  plan,
  { source, artifact = {}, result: extraResult = {} } = {},
) {
  const validation = validatePlan(plan, { storeId: job.store_id });

  const artifactLocation = await persistPlan(job.id, {
    jobId: job.id,
    storeId: job.store_id,
    source,
    dryRun: true,
    generatedAt: new Date().toISOString(),
    validation,
    plan,
    ...artifact,
  });

  log.info("Dry run complete — nothing written", {
    jobId: job.id,
    source,
    products: plan.products.length,
    ok: validation.ok,
  });

  const sample = plan.products.slice(0, 3).map((p) => ({
    externalHandle: p.externalHandle,
    title: p.title,
    isComplete: p.isComplete,
    options: p.options.map((o) => `${o.name}: ${o.values.map((v) => v.value).join(", ")}`),
    variants: p.variants.length,
    firstVariant: p.variants[0]
      ? {
          sku: p.variants[0].sku,
          price: p.variants[0].price,
          stockQty: p.variants[0].stockQty,
          weightGrams: p.variants[0].weightGrams,
          mainImageUrl: p.variants[0].mainImageUrl,
          optionValues: p.variants[0].optionValues,
        }
      : null,
  }));

  // Deliberately SUCCEEDED even when validation failed: the dry run did
  // exactly what it was asked to do. Whether the plan is good is in `result`,
  // not in the job status — a failed status here would read as "the import
  // broke" when nothing was attempted.
  return {
    status: STATUS.SUCCEEDED,
    summary: validation.ok
      ? `Dry run: ${plan.products.length} products would import, nothing was written.`
      : `Dry run: ${plan.products.length} products planned, ${validation.errors.length} would block the import. Nothing was written.`,
    result: {
      stage: "dry-run",
      source,
      productsPlanned: plan.products.length,
      valid: validation.ok,
      errors: validation.errors.slice(0, 25),
      warnings: validation.warnings.slice(0, 25),
      sample,
      planUrl: artifactLocation.remoteUrl,
      ...extraResult,
    },
  };
}

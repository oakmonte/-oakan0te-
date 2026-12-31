// What the rest of the app uses of the importer; its types are in index.d.ts.
import { runCsvJob } from "./csv/index.js";
import { runShopifyJob } from "./shopify/job.js";

export { newProgress } from "./lib/run-plan.js";
export { isBunnyStorageConfigured } from "./storage/bunny.js";

export const HANDLERS = {
  csv: runCsvJob,
  // A file too, despite the name: a Bumpa export has the template's shape.
  bumpa: runCsvJob,
  shopify: runShopifyJob,
};

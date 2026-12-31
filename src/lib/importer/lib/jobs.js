// The words import_jobs.status uses (platform-import-contract skill). Claiming,
// saving progress and finishing a job is import-runner.server.ts.
export const STATUS = {
  PENDING: "pending",
  RUNNING: "running",
  SUCCEEDED: "succeeded",
  FAILED: "failed",
  PARTIAL: "partial",
};

/** Job-level input, e.g. { profile: 'shopify', columnMap: {...} } for CSV. */
export function jobMetadata(job) {
  const meta = job?.metadata;
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  return meta;
}

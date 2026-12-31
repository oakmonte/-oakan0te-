// Orchestrates one CSV import job: plan -> validate -> execute.
//
// The intermediate plan is the point of the split. It makes a bad import
// inspectable *before* it becomes bad rows, it survives the process dying, and
// it turns "why did this product import wrong?" into a diff rather than an
// archaeology session.

import { log } from "../lib/logger.js";
import { jobMetadata } from "../lib/jobs.js";
import { runPlan } from "../lib/run-plan.js";

import { parseCsv, buildResolver } from "./parse.js";
import { getProfile, detectProfile, DEFAULT_PROFILE_ID } from "./profiles/index.js";
import { mapRowsToPlan } from "./map.js";

const MAX_CSV_BYTES = 25 * 1024 * 1024;

/**
 * file_path is whatever the app put there. Today that is a Bunny CDN URL, which
 * is what the existing Bumpa path already relies on. Anything that is not an
 * http(s) URL is rejected loudly rather than guessed at — a path that silently
 * resolves to nothing would fail much later, as "0 products found".
 */
async function fetchCsv(filePath) {
  if (!filePath) throw new Error("Job has no file_path — nothing to import");

  if (!/^https?:\/\//i.test(filePath)) {
    throw new Error(`file_path must be an http(s) URL to the uploaded CSV, got: ${filePath}`);
  }

  const response = await fetch(filePath);
  if (!response.ok) {
    throw new Error(
      `Failed to download CSV (${response.status} ${response.statusText}) from ${filePath.split("?")[0]}`,
    );
  }

  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > MAX_CSV_BYTES) {
    throw new Error(
      `CSV is ${(length / 1024 / 1024).toFixed(1)} MB, over the ${MAX_CSV_BYTES / 1024 / 1024} MB limit`,
    );
  }

  const text = await response.text();
  if (!text.trim()) throw new Error("CSV is empty");
  return text;
}

export async function runCsvJob(job, progress) {
  const jobLog = log.child({ jobId: job.id, storeId: job.store_id, platform: job.platform });

  if (!job.store_id) throw new Error("Job is missing store_id");

  const meta = jobMetadata(job);
  const csvText = await fetchCsv(job.file_path);
  const { rows, headers } = parseCsv(csvText);

  if (rows.length === 0) throw new Error("CSV has a header row but no data rows");

  // An explicitly chosen profile always wins over detection — a seller who
  // picked "Shopify" in the UI knows something the headers may not say.
  let profile;
  let detection = null;
  if (meta.profile) {
    profile = getProfile(meta.profile);
  } else {
    detection = detectProfile(headers);
    profile = detection?.profile ?? getProfile(DEFAULT_PROFILE_ID);
  }

  jobLog.info("Resolved CSV profile", {
    profile: profile.id,
    chosenExplicitly: Boolean(meta.profile),
    detectionScore: detection ? Number(detection.score.toFixed(2)) : null,
    rows: rows.length,
  });

  const { get, resolved, missing } = buildResolver(headers, profile.columns, meta.columnMap ?? {});

  // Either one identifies a product; mapRowsToPlan falls back to the title.
  if (!resolved.handle && !resolved.title) {
    throw new Error(
      `This file has no product name or handle column. Columns found: ${headers.join(", ")}`,
    );
  }

  // 'csv' is the generic fallback: a job that names a real platform (bumpa)
  // keeps that provenance, and an explicitly-chosen profile (shopify) names
  // its own. See mapRowsToPlan.
  const sourcePlatform =
    meta.sourcePlatform ??
    (job.platform && job.platform !== "csv" ? job.platform : profile.sourcePlatform);

  const plan = mapRowsToPlan(rows, get, profile, { storeId: job.store_id, sourcePlatform });

  return runPlan(job, plan, {
    source: `csv:${profile.id}`,
    artifact: {
      profile: profile.id,
      source: { filePath: job.file_path, rows: rows.length, headers },
      columnMapping: { resolved, unmapped: missing },
    },
    result: { profile: profile.id, rows: rows.length },
    progress,
  });
}

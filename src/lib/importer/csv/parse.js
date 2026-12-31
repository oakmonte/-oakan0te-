// CSV reading and header resolution.
//
// Header text from a real export is never clean: BOMs from Excel, inconsistent
// casing, and parenthetical notes like "Description (Short - max 300
// characters)". Everything is normalised to lowercase alphanumeric words so a
// profile can declare its aliases once and still match "Weight (kg)",
// "weight_kg" and "Weight  KG".

import { readCsv } from "./read-csv.js";

export function normalizeHeader(header) {
  return String(header ?? "")
    .replace(/^\uFEFF/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function parseCsv(csvText) {
  const [first = [], ...body] = readCsv(csvText);
  const headers = [...new Set(first.map(normalizeHeader))];
  const rows = body.map((cells) => {
    const row = {};
    first.forEach((header, i) => {
      if (i < cells.length) row[normalizeHeader(header)] = cells[i];
    });
    return row;
  });
  return { rows, headers };
}

/**
 * Resolves canonical field names to actual columns for one file.
 *
 * `overrides` comes from import_jobs.metadata.columnMap and always wins — that
 * is the escape hatch for a CSV no profile recognises, mapped by the seller in
 * the UI instead of by adding code here.
 *
 * @returns {{ get: (row, field) => string|null, resolved: object, missing: string[] }}
 */
export function buildResolver(headers, profileColumns, overrides = {}) {
  const present = new Set(headers);
  const resolved = {};

  for (const [field, aliases] of Object.entries(profileColumns)) {
    const override = overrides[field];
    if (override) {
      const normalized = normalizeHeader(override);
      if (present.has(normalized)) {
        resolved[field] = normalized;
        continue;
      }
      // A mapping pointing at a column that isn't in the file is a mistake worth
      // surfacing, not silently falling back to the profile's guess.
      throw new Error(
        `Column map points "${field}" at "${override}", which is not a column in this CSV`,
      );
    }

    const hit = aliases.map(normalizeHeader).find((alias) => present.has(alias));
    if (hit) resolved[field] = hit;
  }

  const get = (row, field) => {
    const column = resolved[field];
    if (!column) return null;
    const value = row[column];
    if (value === undefined || value === null) return null;
    const trimmed = String(value).trim();
    return trimmed === "" ? null : trimmed;
  };

  return { get, resolved, missing: Object.keys(profileColumns).filter((f) => !resolved[f]) };
}

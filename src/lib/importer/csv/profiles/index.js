// Profile registry.
//
// A profile is a declaration of how one platform's CSV export maps onto the
// canonical fields — column aliases plus a few semantic rules. Adding support
// for a new platform is a new file here, not a change to the mapper, the
// validator or the executor.

import { oakmonteProfile } from "./oakmonte.js";
import { shopifyProfile } from "./shopify.js";
import { normalizeHeader } from "../parse.js";

export const PROFILES = {
  [oakmonteProfile.id]: oakmonteProfile,
  [shopifyProfile.id]: shopifyProfile,
};

export const DEFAULT_PROFILE_ID = oakmonteProfile.id;

export function getProfile(id) {
  if (!id) return PROFILES[DEFAULT_PROFILE_ID];
  const profile = PROFILES[id];
  if (!profile) {
    throw new Error(
      `Unknown CSV profile "${id}". Known profiles: ${Object.keys(PROFILES).join(", ")}`,
    );
  }
  return profile;
}

/**
 * Scores each profile by how many of its declared columns actually appear.
 * Used only when the job didn't name one — an explicit metadata.profile always
 * wins, because a seller who picked "Shopify" in the UI knows something the
 * headers may not say.
 */
export function detectProfile(headers) {
  const present = new Set(headers.map(normalizeHeader));
  let best = null;

  for (const profile of Object.values(PROFILES)) {
    let matched = 0;
    let total = 0;
    for (const aliases of Object.values(profile.columns)) {
      total += 1;
      if (aliases.some((alias) => present.has(normalizeHeader(alias)))) matched += 1;
    }
    const score = total === 0 ? 0 : matched / total;
    if (!best || score > best.score) best = { profile, score, matched, total };
  }

  return best;
}

// Re-hosts CSV image URLs onto Bunny Storage before they reach
// product_variants. A CSV's mainImage/additionalImages columns are whatever
// URL the source platform gave the seller — a Shopify CDN link, a Google
// Drive share, a random web host. None of those are ours: they can rot, get
// taken down, or point at a store the seller no longer controls. Re-hosting
// is what makes an imported product's images survive independently of
// wherever they came from — the same reason ig-mmu/storage.js already does
// this for Instagram media.
//
// Runs only from execute(), never from map.js. The dry run
// (test-universal-import.js) stops at validate and must stay network-free —
// moving this into the plan stage would break that guarantee.

import { createHash } from "node:crypto";
import { pipeUrlToStorage, isBunnyStorageConfigured } from "../storage/bunny.js";
import { log } from "../lib/logger.js";

const PHOTOS_AT_ONCE = 6;

function extensionFrom(url) {
  try {
    const { pathname } = new URL(url);
    const match = /\.[a-z0-9]{2,5}$/i.exec(pathname);
    return match ? match[0].toLowerCase() : ".jpg";
  } catch {
    return ".jpg";
  }
}

// Content-addressed by source URL, not by position — two variants (or two
// different products) that happen to share the exact same source image land
// on the exact same Bunny path, which is what makes the cache below safe: a
// hash collision here would mean two *different* images silently overwrite
// each other in storage, so this has to be collision-resistant, not just fast.
function pathFor(url) {
  const digest = createHash("sha1").update(url).digest("hex");
  return `${digest}${extensionFrom(url)}`;
}

/** One cache per job run, so the same source image is fetched and uploaded once even if ten variants share it. */
export function createMediaCache() {
  return new Map();
}

/**
 * Never throws. A broken source image should not sink an otherwise-good
 * product — validate.js already treats a missing image as a warning, not an
 * error, and a re-host failure is just a later way of arriving at "no image".
 */
async function rehostOne(url, remotePrefix, cache, warnings) {
  if (cache.has(url)) return cache.get(url);

  const remotePath = `${remotePrefix}/${pathFor(url)}`;

  try {
    const hostedUrl = await pipeUrlToStorage(url, remotePath, { imagesOnly: true });
    cache.set(url, hostedUrl);
    return hostedUrl;
  } catch (err) {
    log.warn("Image re-host failed, dropping the image rather than failing the product", {
      remotePath,
      error: err.message,
    });
    warnings.push(
      `Could not fetch image (${err.message}) — dropped rather than left pointing at the source`,
    );
    cache.set(url, null);
    return null;
  }
}

/**
 * Returns a new variants array with mainImageUrl / additionalImageUrls
 * replaced by their Bunny-hosted equivalents. Does not mutate the input.
 *
 * No-ops when Bunny Storage isn't configured, so a local run without Bunny
 * credentials still imports — just with the original source URLs, exactly the
 * behavior that existed before this module did.
 */
export async function rehostProductImages(product, cache) {
  if (!isBunnyStorageConfigured()) return { variants: product.variants, warnings: [] };

  const warnings = [];
  // The handle is the source's own text: a name with "?" or "#" in it, or a
  // Shopify id with slashes, would break the address, so it's hashed.
  const folder = createHash("sha1")
    .update(String(product.externalHandle))
    .digest("hex")
    .slice(0, 16);
  const remotePrefix = `csv/${product.storeId}/${folder}`;
  const variants = [];

  // Fetched several at a time first; the loop below then finds them all cached.
  const urls = [
    ...new Set(
      product.variants
        .flatMap((v) => [v.mainImageUrl, ...(v.additionalImageUrls ?? [])])
        .filter(Boolean),
    ),
  ];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PHOTOS_AT_ONCE, urls.length) }, async () => {
      while (next < urls.length) await rehostOne(urls[next++], remotePrefix, cache, warnings);
    }),
  );

  for (const variant of product.variants) {
    const mainImageUrl = variant.mainImageUrl
      ? await rehostOne(variant.mainImageUrl, remotePrefix, cache, warnings)
      : null;

    const additionalImageUrls = [];
    for (const url of variant.additionalImageUrls ?? []) {
      const hosted = await rehostOne(url, remotePrefix, cache, warnings);
      if (hosted) additionalImageUrls.push(hosted);
    }

    variants.push({ ...variant, mainImageUrl, additionalImageUrls });
  }

  return { variants, warnings };
}

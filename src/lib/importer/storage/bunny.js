// Moves files into Bunny Storage and returns their address. Photos are piped
// straight through, never held in memory. `duplex: 'half'` is mandatory
// whenever a fetch body is a stream: omit it and the request throws.

const env = {
  bunnyStorageZone: () => process.env.BUNNY_STORAGE_ZONE_NAME,
  bunnyStoragePassword: () => process.env.BUNNY_STORAGE_PASSWORD,
  bunnyStorageEndpoint: () => process.env.BUNNY_STORAGE_ENDPOINT || "https://storage.bunnycdn.com",
  bunnyPullZoneHost: () => process.env.BUNNY_PULL_ZONE_HOSTNAME,
};

function assertBunnyStorageEnv() {
  if (!isBunnyStorageConfigured()) throw new Error("File storage is not configured");
}

// Node's fetch has no default timeout. Instagram's CDN is reliably fast, but a
// CSV's image URLs are whatever a seller's spreadsheet happened to contain —
// the least trustworthy input in the whole system — so a source that hangs
// must not use up the time one run has.
const SOURCE_FETCH_TIMEOUT_MS = 15_000;

// Guards a test/low-tier Bunny Storage plan from an oversized or mislabeled
// CSV cell (a "main image" URL that actually points at a video, say). Applied
// only when the source sends Content-Length — a stream without one is let
// through rather than buffered just to measure it first.
const MAX_STORAGE_FETCH_BYTES = 50 * 1024 * 1024;

function storagePutUrl(remotePath) {
  const endpoint = env.bunnyStorageEndpoint().replace(/\/+$/, "");
  const zone = env.bunnyStorageZone();
  return `${endpoint}/${zone}/${remotePath.replace(/^\/+/, "")}`;
}

export function publicUrlFor(remotePath) {
  return `https://${env.bunnyPullZoneHost()}/${remotePath.replace(/^\/+/, "")}`;
}

export function isBunnyStorageConfigured() {
  return Boolean(env.bunnyStorageZone() && env.bunnyStoragePassword() && env.bunnyPullZoneHost());
}

/** Upload an in-memory buffer/string. Used for plan artifacts, not media. */
export async function putBuffer(remotePath, body, contentType = "application/octet-stream") {
  assertBunnyStorageEnv();

  const response = await fetch(storagePutUrl(remotePath), {
    method: "PUT",
    headers: { AccessKey: env.bunnyStoragePassword(), "Content-Type": contentType },
    body,
  });

  if (!response.ok) {
    throw new Error(
      `Bunny Storage upload failed for ${remotePath}: ${response.status} ${await safeText(response)}`,
    );
  }
  return publicUrlFor(remotePath);
}

/** Stream a remote URL straight into Bunny Storage without buffering it. */
export async function pipeUrlToStorage(sourceUrl, remotePath, { imagesOnly = false } = {}) {
  assertBunnyStorageEnv();

  const source = await fetch(sourceUrl, { signal: AbortSignal.timeout(SOURCE_FETCH_TIMEOUT_MS) });
  if (!source.ok || !source.body) {
    throw new Error(`Failed to fetch source ${truncate(sourceUrl)}: ${source.status}`);
  }

  // A share link (Google Drive, Dropbox) answers with a web page, which would
  // otherwise be saved as a broken photo.
  const type = source.headers.get("content-type") ?? "";
  if (imagesOnly && /^(text|video|audio)\/|json/i.test(type)) {
    await source.body.cancel().catch(() => {});
    throw new Error(`${truncate(sourceUrl)} is not a picture (${type.split(";")[0]})`);
  }

  const length = Number(source.headers.get("content-length") ?? 0);
  if (length > MAX_STORAGE_FETCH_BYTES) {
    throw new Error(
      `Source ${truncate(sourceUrl)} is ${(length / 1024 / 1024).toFixed(1)} MB, over the ${MAX_STORAGE_FETCH_BYTES / 1024 / 1024} MB limit`,
    );
  }

  const response = await fetch(storagePutUrl(remotePath), {
    method: "PUT",
    headers: { AccessKey: env.bunnyStoragePassword(), "Content-Type": "application/octet-stream" },
    body: source.body,
    duplex: "half",
  });

  if (!response.ok) {
    throw new Error(
      `Bunny Storage upload failed for ${remotePath}: ${response.status} ${await safeText(response)}`,
    );
  }
  return publicUrlFor(remotePath);
}

async function safeText(response) {
  try {
    return (await response.text()).slice(0, 300);
  } catch {
    return "";
  }
}

// Instagram CDN URLs carry signed query strings that are both enormous and
// credential-bearing; never let a whole one reach a log line.
function truncate(url) {
  return String(url).split("?")[0];
}

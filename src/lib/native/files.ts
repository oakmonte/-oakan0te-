// Getting a Blob from the page to the native side, as a file in the app's
// cache. The bridge carries strings, so the bytes go across as base64, in
// slices: a whole exported video as one string would be too much memory at
// once on a budget phone. App only.

import type { Directory as DirectoryEnum } from "@capacitor/filesystem";

/** Cache subfolder for files handed to the share sheet or the gallery.
 *  Cleared at every launch (clearHandoffFiles), never while a share target
 *  might still be reading. */
const HANDOFF_DIR = "handoff";
/** A multiple of 3 bytes, so every slice encodes to base64 with no padding
 *  and the slices append into one valid file. */
const SLICE_BYTES = 3 * 1024 * 1024;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function safeName(name: string): string {
  const cleaned = name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || "oakmonte";
}

async function cacheDirectory(): Promise<typeof DirectoryEnum.Cache> {
  const { Directory } = await import("@capacitor/filesystem");
  return Directory.Cache;
}

/** Writes `blob` to the app's cache and returns its file:// URI. */
export async function writeHandoffFile(blob: Blob, name: string): Promise<string> {
  const { Filesystem } = await import("@capacitor/filesystem");
  const directory = await cacheDirectory();
  const path = `${HANDOFF_DIR}/${Date.now().toString(36)}-${safeName(name)}`;

  const first = new Uint8Array(await blob.slice(0, SLICE_BYTES).arrayBuffer());
  const { uri } = await Filesystem.writeFile({
    path,
    directory,
    data: toBase64(first),
    recursive: true,
  });
  for (let start = SLICE_BYTES; start < blob.size; start += SLICE_BYTES) {
    const slice = new Uint8Array(await blob.slice(start, start + SLICE_BYTES).arrayBuffer());
    await Filesystem.appendFile({ path, directory, data: toBase64(slice) });
  }
  return uri;
}

/** Deletes one handed-off file. Never throws. */
export async function deleteHandoffFile(uri: string): Promise<void> {
  try {
    const { Filesystem } = await import("@capacitor/filesystem");
    await Filesystem.deleteFile({ path: uri });
  } catch {
    // Already gone, or the next launch clears it.
  }
}

/** Empties the handoff folder. Run at launch: by then no share target from a
 *  previous session can still be reading these files. Never throws. */
export async function clearHandoffFiles(): Promise<void> {
  try {
    const { Filesystem } = await import("@capacitor/filesystem");
    await Filesystem.rmdir({
      path: HANDOFF_DIR,
      directory: await cacheDirectory(),
      recursive: true,
    });
  } catch {
    // Nothing there yet.
  }
}

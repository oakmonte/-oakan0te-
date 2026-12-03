// "Save to phone" inside the Android/iOS app: straight into the gallery.
//
// On the website a save is a share sheet (where iOS keeps "Save Video") or a
// download. In the app there is no download manager, and Android's share
// sheet has no "save to gallery" target, so the app saves the file itself:
// the OakmonteGallery plugin (android/app/src/main/java/.../GalleryPlugin.java)
// copies it into Pictures/Oakmonte or Movies/Oakmonte.
//
// Where that plugin isn't there -- Android 9 and older, an iOS build that
// hasn't implemented it -- the share sheet (share.ts) takes over, which is
// exactly what the website does.

import { registerPlugin } from "@capacitor/core";
import { hasNativePlugin } from "./platform";
import { deleteHandoffFile, writeHandoffFile } from "./files";

type GalleryPlugin = {
  save(options: { path: string; fileName: string; mimeType: string }): Promise<{ uri: string }>;
};

let gallery: GalleryPlugin | null = null;

function galleryPlugin(): GalleryPlugin {
  gallery ??= registerPlugin<GalleryPlugin>("OakmonteGallery");
  return gallery;
}

/** What happened: in the gallery, handed to the share sheet, or the user
 *  dismissed the sheet. Throws only when the file couldn't be handled at all. */
export type SaveOutcome = "saved" | "shared" | "cancelled";

export async function saveFileToPhone(file: File): Promise<SaveOutcome> {
  const mimeType = file.type || "application/octet-stream";
  const media = mimeType.startsWith("image/") || mimeType.startsWith("video/");

  if (media && hasNativePlugin("OakmonteGallery")) {
    const uri = await writeHandoffFile(file, file.name);
    try {
      await galleryPlugin().save({ path: uri, fileName: file.name, mimeType });
      return "saved";
    } catch (err) {
      // "UNAVAILABLE" is Android 9 and older: share instead. Anything else is
      // a real failure the caller should hear about.
      if ((err as { code?: string })?.code !== "UNAVAILABLE") throw err;
    } finally {
      void deleteHandoffFile(uri);
    }
  }

  try {
    await navigator.share({ files: [file] });
    return "shared";
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
    throw err;
  }
}

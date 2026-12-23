import { Capacitor, registerPlugin } from "@capacitor/core";

type NativePhoto = { id: string; uri: string };

const photoCreate = registerPlugin<{
  create(): Promise<{ photo?: NativePhoto; openStudio?: boolean } | undefined>;
  release(options: { id: string }): Promise<void>;
}>("OakmontePhotoCreate");

export async function createNativePhoto(signal: AbortSignal): Promise<Blob | "studio" | null> {
  const result = await photoCreate.create();
  const photo = result?.photo;
  if (!photo) return result?.openStudio ? "studio" : null;

  try {
    if (signal.aborted) return null;
    const response = await fetch(Capacitor.convertFileSrc(photo.uri), {
      signal,
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Couldn’t read the photo from the editor.");
    const blob = await response.blob();
    if (!blob.size) throw new Error("The photo editor returned an empty photo.");
    return blob.type === "image/jpeg" ? blob : blob.slice(0, blob.size, "image/jpeg");
  } finally {
    await photoCreate.release({ id: photo.id }).catch(() => {});
  }
}

import { Capacitor, registerPlugin } from "@capacitor/core";

type NativeVideo = { id: string; uri: string; mimeType: string };
const camera = registerPlugin<{
  record(options: {
    maxSeconds: number;
    offerTrim: boolean;
  }): Promise<{ video?: NativeVideo } | undefined>;
  release(options: { id: string }): Promise<void>;
}>("OakmonteVideoCapture");

/** A dismissed camera returns null. The editor owns the Blob after the temporary
 * file is removed. Using a file URL keeps video bytes off the plugin bridge. */
export async function recordNativeVideo(maxSeconds: number, signal: AbortSignal) {
  const video = (await camera.record({ maxSeconds, offerTrim: true }))?.video;
  if (!video) return null;
  try {
    if (signal.aborted) throw new DOMException("Capture cancelled.", "AbortError");
    const response = await fetch(Capacitor.convertFileSrc(video.uri), {
      signal,
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Couldn’t read the video from the camera.");
    const blob = await response.blob();
    if (!blob.size) throw new Error("The camera returned an empty video.");
    return blob.type === video.mimeType ? blob : blob.slice(0, blob.size, video.mimeType);
  } finally {
    await camera.release({ id: video.id }).catch(() => {});
  }
}

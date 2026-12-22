import { registerPlugin } from "@capacitor/core";
import { authedFetch } from "@/lib/authed-fetch";
import { preparePostVideo } from "@/lib/post-media-upload";
import { deleteHandoffFile, writeHandoffFile } from "./files";
import { resumeTusBytes } from "./resume-tus-bytes";

const endpoint = "https://video.bunnycdn.com/tusupload";
const transfer = registerPlugin<{
  active(options: { key: string }): Promise<{ active: boolean }>;
  send(options: {
    key: string;
    url: string;
    uri: string;
    offset: number;
    videoId: string;
    libraryId: string;
    expires: string;
    signature: string;
  }): Promise<void>;
}>("OakmonteBackgroundVideoUpload");

export type VideoCheckpoint = { key: string; video: Blob; videoId?: string; url?: string };

export async function uploadIosVideo(
  source: Blob,
  saved: VideoCheckpoint | undefined,
  checkpoint: (state: VideoCheckpoint) => Promise<void>,
) {
  const state = saved ?? { key: crypto.randomUUID(), video: await preparePostVideo(source) };
  if (!saved) await checkpoint(state);

  // A previously scheduled system task may still be writing the same upload.
  // Wait for it before reading the offset or sending any more bytes.
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  while ((await transfer.active({ key: state.key })).active) await wait(1500);

  const api = state.videoId
    ? `/api/post-video?videoId=${encodeURIComponent(state.videoId)}`
    : "/api/post-video";
  const authorization = await authedFetch(api, { method: "POST" });
  if (!authorization.ok) throw new Error("Could not authorize the video upload. Try again.");
  const { libraryId, videoId, title, expires, signature } = (await authorization.json()) as {
    libraryId: string;
    videoId: string;
    title: string;
    expires: number;
    signature: string;
  };
  if (!state.videoId) {
    state.videoId = videoId;
    await checkpoint(state);
  }
  const auth = {
    AuthorizationSignature: signature,
    AuthorizationExpire: String(expires),
    VideoId: videoId,
    LibraryId: String(libraryId),
    "Tus-Resumable": "1.0.0",
  };
  if (!state.url) {
    const create = await fetch(endpoint, {
      method: "POST",
      headers: {
        ...auth,
        "Upload-Length": String(state.video.size),
        "Upload-Metadata": `filetype ${btoa(state.video.type || "video/mp4")},title ${btoa(title)}`,
      },
    });
    const location = create.headers.get("Location");
    if (!create.ok || !location) throw new Error("Could not start the video upload");
    const url = new URL(location, endpoint);
    if (url.origin !== new URL(endpoint).origin) throw new Error("Invalid video upload location");
    state.url = url.href;
    await checkpoint(state);
  }

  const uploadUrl = state.url;
  const readOffset = async () => {
    const response = await fetch(uploadUrl, { method: "HEAD", headers: auth, cache: "no-store" });
    const value = response.headers.get("Upload-Offset");
    const offset = value !== null && /^\d+$/.test(value) ? Number(value) : NaN;
    if (!response.ok || !Number.isSafeInteger(offset) || offset > state.video.size) {
      throw new Error("Could not check video upload progress. Try again.");
    }
    return offset;
  };
  await resumeTusBytes(state.video.size, readOffset, async (offset) => {
    const uri = await writeHandoffFile(state.video.slice(offset), `${state.key}.mp4`);
    try {
      await transfer.send({
        key: state.key,
        url: uploadUrl,
        uri,
        offset,
        videoId,
        libraryId,
        expires: String(expires),
        signature,
      });
    } finally {
      await deleteHandoffFile(uri);
    }
    while ((await transfer.active({ key: state.key })).active) await wait(1500);
  });
  return { videoId, bytes: state.video.size };
}

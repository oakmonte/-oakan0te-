import type { IosPostJob } from "@/lib/native/ios-post-jobs";
import { hasNativePlugin, nativePlatform } from "@/lib/native/platform";
import { authedFetch } from "@/lib/authed-fetch";
import { posterFromVideo, uploadPostPhoto, uploadPostVideo } from "@/lib/post-media-upload";

// Posting/saving-a-draft used to block the publish page until the upload
// finished — the seller couldn't leave, and there was nothing to look at but
// a "Posting…" button. This runs the upload in the background instead: the
// caller fires it and navigates away immediately, and PostUploadToast (mounted
// once in __root.tsx) shows progress/errors regardless of what route the
// seller's on when it settles. Plain module state, not React state — same
// "survives navigation" reasoning as capture-handoff.ts.
//
// Every post is its own JOB, and jobs run one at a time, in order. A second
// post started while the first is still uploading (post a video, then a
// photo straight after) waits its turn instead of sharing one global slot --
// that used to revoke the first post's preview, make Retry re-send the WRONG
// post, and let one post's success hide the other's failure.
export type PostUploadKind = "published" | "draft";

// What the toast shows: the job running now, or the last one that finished.
// `preview` is an object URL of that post's cover -- the picked cover, the
// first photo, or a frame from the video. `postId` arrives with success.
export type PostUploadState =
  | { status: "uploading"; kind: PostUploadKind; preview: string | null }
  | { status: "success"; kind: PostUploadKind; preview: string | null; postId: string }
  | { status: "error"; kind: PostUploadKind; preview: string | null; message: string }
  | null;

/** A post on its way, for the profile grid to show in place right away:
 *  queued or uploading, or landed but not yet in the grid's own data. */
export type PendingPost = {
  jobId: number;
  kind: PostUploadKind;
  preview: string | null;
  postId: string | null;
  /** The store it was posted from. */
  storeId: string | null;
};

type Job = {
  id: number;
  fd: FormData;
  kind: PostUploadKind;
  preview: string | null;
  postId: string | null;
  phase: "queued" | "uploading" | "landed" | "failed";
  /** The /api/posts form once every file is up. A retry after a failure at
   *  the final step re-sends just this, instead of uploading every photo and
   *  video again (and opening fresh video slots each time). */
  publishForm?: FormData;
  ios?: IosPostJob;
  preparation?: Promise<{ error: unknown } | void>;
};

let nextJobId = 1;
const queue: Job[] = [];
let active: Job | null = null;
let failed: Job | null = null;
// Landed jobs stay listed briefly so the grid can keep the tile up until its
// refetch has the real post; then they're dropped and their previews freed.
const landed: Job[] = [];
const LANDED_KEEP_MS = 30_000;

let state: PostUploadState = null;
let pendingSnapshot: PendingPost[] = [];
let landedAt = 0;
const listeners = new Set<() => void>();

function notify() {
  const jobs = [...(active ? [active] : []), ...queue, ...landed];
  pendingSnapshot = jobs.map((j) => ({
    jobId: j.id,
    kind: j.kind,
    preview: j.preview,
    postId: j.postId,
    storeId: String(j.fd.get("storeId") ?? "") || null,
  }));
  listeners.forEach((l) => l());
}

function setState(next: PostUploadState) {
  state = next;
  notify();
}

function release(job: Job) {
  if (job.preview) URL.revokeObjectURL(job.preview);
  job.preview = null;
}

export function subscribePostUpload(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPostUploadSnapshot(): PostUploadState {
  return state;
}

/** Posts on their way (see PendingPost). Same subscription as above. */
export function getPendingPostsSnapshot(): PendingPost[] {
  return pendingSnapshot;
}

/** When a post last landed (ms epoch, 0 = never this session). A grid whose
 *  data is older than this refetches, even one that wasn't mounted when it
 *  happened -- publishing navigates away from the profile. */
export function getLastLandedAt(): number {
  return landedAt;
}

// The publish screen still builds one FormData holding every file. This
// takes the files back out, puts each one into Bunny on its own (see
// post-media-upload.ts -- Vercel refuses request bodies over 4.5 MB, which is
// what broke video posts), and sends /api/posts the rest of the form plus
// the URLs and video ids.
/** The post's cover image as a Blob: the picked cover, else the first photo,
 *  else a frame grabbed from the first video. Also what's uploaded as the
 *  thumbnail of a video post that had no cover picked. */
async function coverOf(fd: FormData): Promise<{ blob: Blob | null; isPoster: boolean }> {
  const picked = fd.get("thumbnail");
  if (picked instanceof Blob && picked.size > 0) return { blob: picked, isPoster: true };
  const first = fd.getAll("files").find((f): f is File => f instanceof File);
  const types = JSON.parse(String(fd.get("mediaTypes") ?? "[]")) as string[];
  if (!first) return { blob: null, isPoster: false };
  if (types[0] === "video") return { blob: await posterFromVideo(first), isPoster: true };
  return { blob: first, isPoster: false };
}

async function toPublishForm(
  fd: FormData,
  poster: Blob | null,
  ios?: IosPostJob,
): Promise<FormData> {
  const files = fd.getAll("files").filter((f): f is File => f instanceof File);
  const types = JSON.parse(String(fd.get("mediaTypes") ?? "[]")) as string[];
  const thumbnail = poster;

  const items: (
    | { type: "photo"; url: string; bytes: number }
    | { type: "video"; videoId: string; bytes: number }
  )[] = [];
  for (const [i, file] of files.entries()) {
    if (types[i] === "video") {
      if (ios) {
        const { uploadIosVideo } = await import("./native/background-video-upload");
        const { saveIosPost } = await import("./native/ios-post-jobs");
        const video = await uploadIosVideo(file, ios.videos[i], async (checkpoint) => {
          ios.videos[i] = checkpoint;
          await saveIosPost(ios);
        });
        items.push({ type: "video", ...video });
      } else {
        items.push({ type: "video", ...(await uploadPostVideo(file)) });
      }
    } else {
      items.push({ type: "photo", ...(await uploadPostPhoto(file, `media-${i}`)) });
    }
  }

  const out = new FormData();
  for (const [key, value] of fd.entries()) {
    if (key === "files" || key === "mediaTypes" || key === "thumbnail" || key === "audio") continue;
    out.append(key, value);
  }
  out.set("items", JSON.stringify(items));
  if (thumbnail instanceof Blob && thumbnail.size > 0) {
    out.set("thumbnailUrl", (await uploadPostPhoto(thumbnail, "thumbnail")).url);
  }
  return out;
}

async function runJob(job: Job) {
  job.phase = "uploading";
  setState({ status: "uploading", kind: job.kind, preview: job.preview });
  try {
    if (job.preparation) {
      const result = await job.preparation;
      job.preparation = undefined;
      if (result) throw result.error;
    }
    if (canQueueIosVideo() && hasVideo(job.fd)) await persistIosJob(job);
    // A retry that already has its publish form needs no cover: the poster
    // was uploaded the first time round and the preview is still held.
    const cover = job.publishForm ? { blob: null, isPoster: false } : await coverOf(job.fd);
    if (!job.preview && cover.blob) {
      job.preview = URL.createObjectURL(cover.blob);
      setState({ status: "uploading", kind: job.kind, preview: job.preview });
    }
    const publishForm =
      job.publishForm ?? (await toPublishForm(job.fd, cover.isPoster ? cover.blob : null, job.ios));
    if (job.ios) {
      publishForm.set("iosUploadPostId", job.ios.id);
      publishForm.set("iosUploadOwner", job.ios.owner);
      job.ios.publishEntries = Array.from(publishForm.entries());
      const { saveIosPost } = await import("./native/ios-post-jobs");
      await saveIosPost(job.ios);
    }
    job.publishForm = publishForm;
    const res = await authedFetch("/api/posts", { method: "POST", body: publishForm });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}) as { error?: string });
      throw new Error(body.error || "Could not publish");
    }
    const { id } = (await res.json()) as { id: string };
    if (job.ios) {
      const { removeIosPost } = await import("./native/ios-post-jobs");
      await removeIosPost(job.ios.id);
    }
    job.postId = id;
    job.phase = "landed";
    landed.push(job);
    landedAt = Date.now();
    setState({ status: "success", kind: job.kind, preview: job.preview, postId: id });
    setTimeout(() => {
      // Only clear the toast if nothing newer has replaced it since.
      if (state?.status === "success" && state.postId === id) setState(null);
    }, 4000);
    setTimeout(() => {
      const i = landed.indexOf(job);
      if (i >= 0) landed.splice(i, 1);
      release(job);
      notify();
    }, LANDED_KEEP_MS);
  } catch (err) {
    job.phase = "failed";
    // The queue pauses on a failure (see finally), so there's never an older
    // failure still waiting here.
    failed = job;
    setState({
      status: "error",
      kind: job.kind,
      preview: job.preview,
      message: err instanceof Error ? err.message : "Could not publish",
    });
  } finally {
    active = null;
    // A failure stops the queue until the seller retries or dismisses it.
    // Moving straight on to the next post replaced the error toast with
    // "Posting…" in the same tick, so the failed post just vanished with no
    // Retry anywhere.
    if (failed) notify();
    else pump();
  }
}

function pump() {
  if (active || failed) {
    // Still show anything newly queued in the grid straight away.
    notify();
    return;
  }
  const next = queue.shift();
  if (!next) {
    notify();
    return;
  }
  active = next;
  void runJob(next);
}

function canQueueIosVideo() {
  return nativePlatform() === "ios" && hasNativePlugin("OakmonteBackgroundVideoUpload");
}

function hasVideo(form: FormData) {
  return (JSON.parse(String(form.get("mediaTypes") ?? "[]")) as string[]).includes("video");
}

async function persistIosJob(job: Job) {
  const { iosUploadOwner, saveIosPost } = await import("./native/ios-post-jobs");
  const owner = await iosUploadOwner();
  if (!owner || (job.ios && job.ios.owner !== owner)) {
    throw new Error("Sign in to the account that started this upload to resume.");
  }
  if (job.ios) {
    await saveIosPost(job.ios);
    return;
  }
  const ios: IosPostJob = {
    id: crypto.randomUUID(),
    owner,
    createdAt: Date.now(),
    kind: job.kind,
    entries: Array.from(job.fd.entries()),
    videos: {},
  };
  job.ios = ios;
  await saveIosPost(ios);
}

function restoreForm(entries: IosPostJob["entries"]) {
  const form = new FormData();
  for (const [key, value] of entries) form.append(key, value);
  return form;
}

export async function resumeIosPostUploads() {
  if (!canQueueIosVideo()) return;
  const { iosUploadOwner, listIosPosts } = await import("./native/ios-post-jobs");
  const owner = await iosUploadOwner();
  if (!owner) return;
  const saved = await listIosPosts(owner);
  const known = new Set([active, failed, ...queue, ...landed].map((job) => job?.ios?.id));
  for (const ios of saved) {
    if (known.has(ios.id)) continue;
    queue.push({
      id: nextJobId++,
      fd: restoreForm(ios.entries),
      ios,
      kind: ios.kind,
      preview: null,
      postId: null,
      phase: "queued",
      publishForm: ios.publishEntries && restoreForm(ios.publishEntries),
    });
  }
  if (failed?.ios?.owner === owner) retryPostUpload();
  else pump();
}

/** Kicks off a post/draft upload in the background. Caller should navigate
 *  away immediately after calling this rather than awaiting it. Queued
 *  behind any upload already running. */
export function startPostUpload(fd: FormData, kind: PostUploadKind) {
  const job: Job = { id: nextJobId++, fd, kind, preview: null, postId: null, phase: "queued" };
  if (canQueueIosVideo() && hasVideo(fd)) {
    job.preparation = persistIosJob(job).catch((error: unknown) => ({ error }));
  }
  queue.push(job);
  pump();
}

/** Retries the post that failed -- that exact one, with the FormData it
 *  failed with (its Blobs were read in at capture time, so whatever the
 *  seller has done since doesn't matter). */
export function retryPostUpload() {
  const job = failed;
  if (!job) return;
  failed = null;
  job.phase = "queued";
  queue.unshift(job);
  pump();
}

export function dismissPostUpload() {
  const job = failed;
  if (!job?.ios) {
    finishDismiss(job);
    return;
  }
  const id = job.ios.id;
  void import("./native/ios-post-jobs")
    .then(({ removeIosPost }) => removeIosPost(id))
    .then(() => {
      if (failed === job) finishDismiss(job);
    })
    .catch(() => {
      if (failed === job)
        setState({
          status: "error",
          kind: job.kind,
          preview: job.preview,
          message: "Could not remove the local upload. Try again.",
        });
    });
}

function finishDismiss(job: Job | null) {
  if (job) release(job);
  failed = null;
  setState(null);
  pump();
}

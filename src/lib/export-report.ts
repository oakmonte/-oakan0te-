import { track } from "@/lib/analytics";

// Video export failures, sent to PostHog so we hear about one before a seller
// has to screenshot it. Before this, "Couldn't make your video" was seen only
// by whoever held the phone (2026-12-11: four rounds of iPhone screenshots).
//
// Two events:
//   video_export_failed   -- the seller saw the error.
//   video_export_retried  -- a first attempt failed and the editor retried on
//                            its own; the seller may never have noticed. A rise
//                            here is the early warning for the event above.
//
// Device, OS and browser come with every PostHog event already. Nothing here
// is personal: an error's name and message are the browser's or ours (codec
// and encoder text, no file names or captions), cut short, and the stack
// names our own chunks.

export type ExportSurface = "studio" | "video-editor" | "after-shot" | "trim" | "upload";

export type ExportFailure = {
  where: ExportSurface;
  /** The step that threw, when the surface knows it ("encode", "cover"). */
  stage?: string;
  /** Plain numbers or short labels only: clip counts, durations, sizes. */
  extra?: Record<string, string | number | boolean | null | undefined>;
};

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** The properties sent for one failure. Exported for tests. */
export function failureProps(err: unknown, info: ExportFailure): Record<string, unknown> {
  const e = err instanceof Error ? err : null;
  const g = globalThis as { VideoEncoder?: unknown; AudioEncoder?: unknown };
  return {
    where: info.where,
    stage: info.stage ?? null,
    error_name: e?.name ?? typeof err,
    error_message: cut(e ? e.message : String(err), 300),
    // Safari's TypeErrors say only "Type error"; the first frames say which
    // call threw.
    error_at: e?.stack ? cut(e.stack.split("\n").slice(0, 3).join(" | "), 400) : null,
    has_video_encoder: typeof g.VideoEncoder === "function",
    has_audio_encoder: typeof g.AudioEncoder === "function",
    ...info.extra,
  };
}

function send(event: string, err: unknown, info: ExportFailure) {
  // Reporting must never be the thing that breaks an export.
  try {
    track(event, failureProps(err, info));
  } catch {
    /* nothing to do */
  }
}

/** The seller saw "Couldn't make your video". */
export function reportExportFailed(err: unknown, info: ExportFailure): void {
  send("video_export_failed", err, info);
}

/** A first attempt failed and the editor is retrying on its own. */
export function reportExportRetried(err: unknown, info: ExportFailure): void {
  send("video_export_retried", err, info);
}

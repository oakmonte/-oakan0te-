import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImageIcon } from "lucide-react";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { BLANK_IMAGE } from "@/lib/blank-image";

async function coverJpeg(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const scale = Math.min(1, 1440 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Couldn’t prepare that cover.");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn’t prepare that cover."))),
      "image/jpeg",
      0.92,
    );
  });
}

export default function CoverPickerSheet({
  url,
  onPick,
  onClose,
}: {
  url: string;
  onPick: (blob: Blob) => void | Promise<void>;
  onClose: () => void;
}) {
  useOverlayHistory(true, onClose);
  useBodyScrollLock(true);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);
  const [duration, setDuration] = useState(0);
  const [at, setAt] = useState(0);
  const [frameReady, setFrameReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(create: () => Promise<Blob>) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await onPick(await create());
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t save the cover.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function capture() {
    const video = videoRef.current;
    if (!video || video.seeking || video.readyState < 2 || !video.videoWidth) return;
    void save(() => coverJpeg(video, video.videoWidth, video.videoHeight));
  }

  async function imageFrom(file: File) {
    const bitmap = await createImageBitmap(file);
    try {
      return await coverJpeg(bitmap, bitmap.width, bitmap.height);
    } finally {
      bitmap.close();
    }
  }

  const end = Math.max(0, duration - 0.05);
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Choose cover"
      className="fixed inset-0 z-[140] flex h-dvh flex-col bg-black text-white"
    >
      <div className="flex shrink-0 items-center justify-between px-4 pb-3 pt-[calc(env(safe-area-inset-top)+12px)]">
        <button onClick={onClose} disabled={saving} type="button" className="text-sm text-white/70">
          Cancel
        </button>
        <span className="text-[15px] font-semibold">Choose cover</span>
        <button
          onClick={capture}
          type="button"
          disabled={saving || !frameReady}
          className="text-sm font-semibold disabled:opacity-40"
        >
          {saving ? "Saving…" : "Done"}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-6">
        <video
          ref={videoRef}
          src={url}
          poster={frameReady ? undefined : BLANK_IMAGE}
          crossOrigin="anonymous"
          muted
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          preload="auto"
          onDurationChange={(event) => {
            const length = event.currentTarget.duration;
            setDuration(Number.isFinite(length) ? length : 0);
          }}
          onLoadedData={() => setFrameReady(true)}
          onCanPlay={() => setFrameReady(true)}
          onSeeking={() => setFrameReady(false)}
          onSeeked={() => setFrameReady(true)}
          onError={() => {
            setFrameReady(false);
            setError("Couldn’t load video frames. You can still upload an image.");
          }}
          className="h-full w-full rounded-xl object-contain"
        />
      </div>
      <div className="shrink-0 px-6 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-4">
        <div className="flex items-center gap-3">
          <span className="text-xs tabular-nums text-white/60">{at.toFixed(1)}s</span>
          <input
            type="range"
            min={0}
            max={end}
            step={0.05}
            value={Math.min(at, end)}
            disabled={saving || end <= 0}
            onChange={(event) => {
              const next = Number(event.target.value);
              const video = videoRef.current;
              if (!video || video.currentTime === next) return;
              setAt(next);
              setFrameReady(false);
              video.currentTime = next;
            }}
            aria-label="Cover frame"
            className="oak-adjust-range flex-1"
          />
        </div>
        {error && (
          <p role="alert" className="mt-2 text-center text-sm text-red-300">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={saving}
            className="oak-motion-control flex items-center gap-2 rounded-full bg-white/15 px-5 py-2.5 text-sm font-semibold disabled:opacity-40"
          >
            <ImageIcon size={16} /> Upload an image
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void save(() => imageFrom(file));
            }}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}

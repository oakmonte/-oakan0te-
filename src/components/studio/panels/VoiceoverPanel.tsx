import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { StudioSheet } from "../controls";
import { formatTimecode } from "@/lib/studio/types";
import { canOpenAppSettings } from "@/lib/native/settings";

// Talk over the video. Recorded in the app, never picked from the phone: a
// sound on a post is Oakmonte distributing it, and the one sound a seller
// unquestionably has the rights to is their own voice, recorded here — see
// POSTPONED "Decided against", which names in-app recording as the way back.
//
// The timeline plays while you talk, silenced, so you can time the words to
// the picture without the video's own sound going back into the mic. The
// take lands as a voiceover chip where recording began, and music ducks
// under it (ducking.ts).

/** iOS Safari records MP4/AAC and can't decode WebM; Chrome records WebM and
 *  decodes both. Ask for MP4 first so a take made on an iPhone plays on one. */
function recorderMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  for (const type of ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"]) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return undefined;
}

export function VoiceoverPanel({
  playing,
  currentTime,
  onStart,
  onStop,
  onRecorded,
  onDone,
}: {
  playing: boolean;
  currentTime: number;
  /** Start the timeline playing, silenced. */
  onStart: () => void;
  /** Stop it and give the sound back. */
  onStop: () => void;
  onRecorded: (blob: Blob, startTime: number) => void;
  onDone: () => void;
}) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const startedAt = useRef(0);
  const stopRef = useRef<() => void>(() => {});

  async function start() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser can't record sound.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch {
      setError(
        canOpenAppSettings()
          ? "Oakmonte needs your microphone for this. Turn on Microphone in Oakmonte's settings (phone Settings → Apps → Oakmonte → Permissions)."
          : "Oakmonte needs your microphone for this. Allow it in your browser's settings.",
      );
      return;
    }
    const mimeType = recorderMime();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/mp4" });
      if (blob.size > 0) onRecorded(blob, startedAt.current);
    };
    startedAt.current = currentTime;
    recorderRef.current = recorder;
    recorder.start();
    setRecording(true);
    onStart();
  }

  function stop() {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    setRecording(false);
    onStop();
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }
  stopRef.current = stop;

  // The video ran out: the take ends with it.
  useEffect(() => {
    if (recording && !playing) stopRef.current();
  }, [recording, playing]);

  // Closing the sheet mid-take keeps what was said rather than throwing it away.
  useEffect(() => () => stopRef.current(), []);

  return (
    <StudioSheet title="Voiceover" onDone={onDone}>
      <div className="flex items-center gap-4 pb-3 pt-1">
        <button
          type="button"
          onClick={() => (recording ? stop() : void start())}
          aria-label={recording ? "Stop recording" : "Start recording"}
          className={`oak-motion-control flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-full active:scale-95 ${
            recording ? "bg-white text-[#E5484D]" : "bg-[#E5484D] text-white"
          }`}
          style={{ boxShadow: recording ? "0 0 0 6px rgba(229,72,77,0.35)" : undefined }}
        >
          {recording ? <Square size={24} fill="currentColor" /> : <Mic size={28} />}
        </button>
        <div className="min-w-0 flex-1">
          {recording ? (
            <>
              <p className="flex items-center gap-2 text-[17px] font-semibold">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#E5484D]" />
                Recording {formatTimecode(Math.max(0, currentTime - startedAt.current), false)}
              </p>
              <p className="pt-1 text-[15px] text-white/80">Tap the square to stop.</p>
            </>
          ) : (
            <>
              <p className="text-[17px] font-semibold">
                Record from {formatTimecode(currentTime, false)}
              </p>
              {/* The video plays silently while you talk, so you can time the
                  words to it; headphones keep its sound out of the mic. */}
              <p className="pt-1 text-[15px] text-white/80">The video plays while you talk.</p>
            </>
          )}
        </div>
      </div>
      {error && <p className="pb-3 text-[15px] leading-snug text-red-300">{error}</p>}
    </StudioSheet>
  );
}

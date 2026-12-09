import { AudioLines, Loader2, Mic, Music4, Scissors, Sparkles, Unlink } from "lucide-react";
import { ActionButton, OptionTile, StudioSheet } from "../controls";
import type { VideoClip } from "@/lib/studio/types";

// Everything that adds or shapes sound, as three big doors and one tool.
// It was six pills in a row that ran off the screen plus a sentence about
// beats; now the three ways to add sound are always visible, and the beat
// tool says what it will do next.

export function SoundPanel({
  clip,
  canDetach,
  onAddMusic,
  onAddEffect,
  onVoiceover,
  loading,
  onDetach,
  onDetectBeats,
  onCutToBeats,
  beatCount,
  bpm,
  detecting,
  onDone,
}: {
  clip: VideoClip | null;
  canDetach: boolean;
  onAddMusic: () => void;
  onAddEffect: () => void;
  onVoiceover: () => void;
  /** A library sound is downloading; it lands at the playhead when done. */
  loading: boolean;
  onDetach: () => void;
  onDetectBeats: () => void;
  onCutToBeats: () => void;
  beatCount: number;
  bpm: number | null;
  detecting: boolean;
  onDone: () => void;
}) {
  const showDetach = !!clip && canDetach && !clip.audioDetached;
  return (
    <StudioSheet title="Sound" onDone={onDone}>
      <div className="grid grid-cols-3 gap-2 pb-3">
        <OptionTile
          label="Music"
          icon={loading ? <Loader2 size={22} className="animate-spin" /> : <Music4 size={22} />}
          onClick={onAddMusic}
          disabled={loading}
        />
        <OptionTile
          label="Effects"
          icon={<Sparkles size={22} />}
          onClick={onAddEffect}
          disabled={loading}
        />
        <OptionTile label="Voiceover" icon={<Mic size={22} />} onClick={onVoiceover} />
      </div>

      {loading && (
        <p className="flex items-center justify-center gap-2 pb-3 text-[15px] text-white/85">
          <Loader2 size={16} className="animate-spin" /> Getting the sound…
        </p>
      )}

      {/* Find first, then cut: the beats show on the timeline in between, so
          the seller sees where the cuts will land before making them. */}
      <div className={`grid gap-2 pb-1 ${showDetach ? "grid-cols-2" : "grid-cols-1"}`}>
        {beatCount > 0 ? (
          <ActionButton icon={<Scissors size={18} />} onClick={onCutToBeats}>
            Cut on the beat
          </ActionButton>
        ) : (
          <ActionButton
            tone="secondary"
            icon={
              detecting ? <Loader2 size={18} className="animate-spin" /> : <AudioLines size={18} />
            }
            onClick={onDetectBeats}
            disabled={detecting}
          >
            {detecting ? "Listening…" : "Find the beat"}
          </ActionButton>
        )}
        {showDetach && (
          <ActionButton tone="secondary" icon={<Unlink size={18} />} onClick={onDetach}>
            Separate sound
          </ActionButton>
        )}
      </div>
      {beatCount > 0 && (
        <p className="pb-2 pt-1 text-center text-[15px] text-white/85">
          {beatCount} beats{bpm ? ` · ${bpm} BPM` : ""} marked on the timeline
        </p>
      )}
    </StudioSheet>
  );
}

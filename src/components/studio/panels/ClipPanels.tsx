import { useState } from "react";
import {
  Ban,
  Blend,
  ChevronsRight,
  Link2,
  Maximize,
  Play,
  Snail,
  Unlink,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import {
  ActionButton,
  ChipRow,
  EmptyHint,
  OptionTile,
  PanelTabs,
  Pill,
  StudioSheet,
  StudioSlider,
} from "../controls";
import {
  MAX_SPEED,
  MIN_SPEED,
  SPEED_PRESETS,
  TRANSITION_PRESETS,
  clipDuration,
  formatTimecode,
  type AudioClip,
  type TransitionKind,
  type VideoClip,
} from "@/lib/studio/types";

type Group = { begin: () => void; end: () => void };

/** "1.5×", "0.25×" — how speeds are said, without trailing zeros. */
const times = (v: number) => `${Number(v.toFixed(2))}×`;
const seconds = (v: number) => `${v.toFixed(1)} s`;

export function SpeedPanel({
  clip,
  onSpeed,
  onRevealRamp,
  onDone,
  group,
}: {
  clip: VideoClip | null;
  onSpeed: (speed: number) => void;
  onRevealRamp: () => void;
  onDone: () => void;
  group: Group;
}) {
  if (!clip) {
    return (
      <StudioSheet title="Speed" onDone={onDone}>
        <EmptyHint>Tap a clip on the timeline first.</EmptyHint>
      </StudioSheet>
    );
  }
  return (
    <StudioSheet
      // How long it now plays, so the effect of a speed is a number you can
      // see rather than something to work out.
      title={`Speed · plays ${seconds(clipDuration(clip))}`}
      onDone={onDone}
      onReset={() => onSpeed(1)}
      resetDisabled={clip.speed === 1}
    >
      <ChipRow>
        {SPEED_PRESETS.map((s) => (
          <Pill key={s} active={clip.speed === s} onClick={() => onSpeed(s)}>
            {s === 1 ? "Normal" : times(s)}
          </Pill>
        ))}
      </ChipRow>
      <StudioSlider
        label="Speed"
        value={clip.speed}
        min={MIN_SPEED}
        max={MAX_SPEED}
        step={0.05}
        origin={1}
        format={times}
        onChange={onSpeed}
        onCommitStart={group.begin}
        onCommitEnd={group.end}
      />
      {/* The shot every Oakmonte seller is actually trying to cut: normal speed
          into the turn, slow through the reveal, normal out. Three splits and
          two speed changes, as one tap. */}
      <div className="pb-1 pt-2">
        <ActionButton tone="secondary" icon={<Snail size={19} />} onClick={onRevealRamp}>
          Slow-mo at the playhead
        </ActionButton>
      </div>
    </StudioSheet>
  );
}

export function ClipVolumePanel({
  clip,
  onVolume,
  onToggleMute,
  onDetach,
  onDone,
  group,
  canDetach,
}: {
  clip: VideoClip | null;
  onVolume: (v: number) => void;
  onToggleMute: () => void;
  onDetach: () => void;
  onDone: () => void;
  group: Group;
  /** The clip has sound at all. */
  canDetach: boolean;
}) {
  if (!clip) {
    return (
      <StudioSheet title="Volume" onDone={onDone}>
        <EmptyHint>Tap a clip on the timeline first.</EmptyHint>
      </StudioSheet>
    );
  }
  if (!canDetach) {
    return (
      <StudioSheet title="Volume" onDone={onDone}>
        <EmptyHint>This clip has no sound.</EmptyHint>
      </StudioSheet>
    );
  }
  if (clip.audioDetached) {
    return (
      <StudioSheet title="Volume" onDone={onDone}>
        <EmptyHint>
          This clip&rsquo;s sound is on its own track now. Tap it on the timeline to change it.
        </EmptyHint>
      </StudioSheet>
    );
  }
  return (
    <StudioSheet
      title="Volume"
      onDone={onDone}
      onReset={() => onVolume(1)}
      resetDisabled={clip.volume === 1}
    >
      <div className={clip.muted ? "opacity-40" : undefined}>
        <StudioSlider
          label={clip.muted ? "Volume (muted)" : "Volume"}
          value={Math.round(clip.volume * 100)}
          min={0}
          max={200}
          suffix="%"
          onChange={(v) => onVolume(v / 100)}
          onCommitStart={group.begin}
          onCommitEnd={group.end}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 pb-1 pt-2">
        <ActionButton
          tone={clip.muted ? "primary" : "secondary"}
          icon={clip.muted ? <Volume2 size={19} /> : <VolumeX size={19} />}
          onClick={onToggleMute}
        >
          {clip.muted ? "Unmute" : "Mute"}
        </ActionButton>
        <ActionButton tone="secondary" icon={<Unlink size={18} />} onClick={onDetach}>
          Separate sound
        </ActionButton>
      </div>
    </StudioSheet>
  );
}

type AudioTab = "trim" | "volume" | "fade" | "timing";

export function AudioClipPanel({
  audio,
  sourceDuration,
  startOnTrim,
  currentTime,
  onPatch,
  onDelete,
  onReattach,
  onDone,
  group,
}: {
  audio: AudioClip;
  sourceDuration: number;
  startOnTrim: boolean;
  currentTime: number;
  onPatch: (patch: Partial<AudioClip>) => void;
  onDelete: () => void;
  onReattach: () => void;
  onDone: () => void;
  group: Group;
}) {
  const [tab, setTab] = useState<AudioTab>(startOnTrim ? "trim" : "volume");
  const length = (audio.outPoint - audio.inPoint) / audio.speed;
  const minLength = Math.min(0.1, sourceDuration);
  const title =
    audio.kind === "detached"
      ? "Clip sound"
      : audio.kind === "voiceover"
        ? "Voiceover"
        : audio.label || (audio.kind === "sfx" ? "Sound effect" : "Music");
  return (
    <StudioSheet
      title={title}
      onDone={onDone}
      onDelete={onDelete}
      deleteLabel={`Delete ${audio.kind === "detached" ? "this sound" : title}`}
    >
      <PanelTabs<AudioTab>
        tabs={[
          { id: "trim", label: "Trim" },
          { id: "volume", label: "Volume" },
          { id: "fade", label: "Fade" },
          { id: "timing", label: "Timing" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "trim" && (
        <>
          <StudioSlider
            label="Start"
            value={audio.inPoint}
            min={0}
            max={sourceDuration}
            step={0.05}
            format={seconds}
            onChange={(v) =>
              onPatch({ inPoint: Math.min(v, Math.max(0, audio.outPoint - minLength)) })
            }
            onCommitStart={group.begin}
            onCommitEnd={group.end}
          />
          <StudioSlider
            label="End"
            value={audio.outPoint}
            min={0}
            max={sourceDuration}
            step={0.05}
            format={seconds}
            onChange={(v) =>
              onPatch({
                outPoint: Math.min(sourceDuration, Math.max(v, audio.inPoint + minLength)),
              })
            }
            onCommitStart={group.begin}
            onCommitEnd={group.end}
          />
          <p className="px-1 pb-2 text-xs tabular-nums text-white/60">{seconds(length)} selected</p>
        </>
      )}
      {tab === "volume" && (
        <>
          <div className={audio.muted ? "opacity-40" : undefined}>
            <StudioSlider
              label={audio.muted ? "Volume (muted)" : "Volume"}
              value={Math.round(audio.volume * 100)}
              min={0}
              max={200}
              suffix="%"
              resetTo={100}
              onChange={(v) => onPatch({ volume: v / 100, muted: false })}
              onCommitStart={group.begin}
              onCommitEnd={group.end}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 pb-1 pt-2">
            <ActionButton
              tone={audio.muted ? "primary" : "secondary"}
              icon={audio.muted ? <Volume2 size={19} /> : <VolumeX size={19} />}
              onClick={() => onPatch({ muted: !audio.muted })}
            >
              {audio.muted ? "Unmute" : "Mute"}
            </ActionButton>
            {audio.kind === "detached" && (
              // Back under its clip, where it came from.
              <ActionButton tone="secondary" icon={<Link2 size={18} />} onClick={onReattach}>
                Put back on clip
              </ActionButton>
            )}
          </div>
        </>
      )}
      {tab === "fade" && (
        <>
          <StudioSlider
            label="Fade in"
            value={Number(audio.fadeIn.toFixed(2))}
            min={0}
            max={Math.max(0.1, length / 2)}
            step={0.05}
            format={seconds}
            resetTo={0}
            onChange={(v) => onPatch({ fadeIn: v })}
            onCommitStart={group.begin}
            onCommitEnd={group.end}
          />
          <StudioSlider
            label="Fade out"
            value={Number(audio.fadeOut.toFixed(2))}
            min={0}
            max={Math.max(0.1, length / 2)}
            step={0.05}
            format={seconds}
            resetTo={0}
            onChange={(v) => onPatch({ fadeOut: v })}
            onCommitStart={group.begin}
            onCommitEnd={group.end}
          />
        </>
      )}
      {tab === "timing" && (
        <>
          <StudioSlider
            label="Starts at"
            value={Number(audio.timelineStart.toFixed(2))}
            min={0}
            max={Math.max(0.1, audio.timelineStart + length + 5)}
            step={0.05}
            format={(v) => formatTimecode(v)}
            onChange={(v) => onPatch({ timelineStart: v })}
            onCommitStart={group.begin}
            onCommitEnd={group.end}
          />
          <div className="pb-1 pt-2">
            <ActionButton
              tone="secondary"
              icon={<ChevronsRight size={19} />}
              onClick={() => onPatch({ timelineStart: currentTime })}
            >
              Start at the playhead
            </ActionButton>
          </div>
        </>
      )}
    </StudioSheet>
  );
}

const TRANSITION_ICONS: Record<TransitionKind, typeof Ban> = {
  none: Ban,
  dissolve: Blend,
  flash: Zap,
  slide: ChevronsRight,
  zoom: Maximize,
};

export function TransitionPanel({
  clip,
  onSet,
  onPreview,
  onDone,
  group,
}: {
  clip: VideoClip | null;
  onSet: (kind: string, duration: number) => void;
  /** Play across the cut so the transition can be seen, not imagined. */
  onPreview: () => void;
  onDone: () => void;
  group: Group;
}) {
  if (!clip) {
    return (
      <StudioSheet title="Transition" onDone={onDone}>
        <EmptyHint>Tap the marker between two clips to add a transition.</EmptyHint>
      </StudioSheet>
    );
  }
  const current = clip.transitionIn;
  return (
    <StudioSheet
      title="Transition"
      onDone={onDone}
      onReset={() => onSet("none", 0)}
      resetDisabled={current.kind === "none"}
    >
      <div className="grid grid-cols-5 gap-2 pb-2">
        {TRANSITION_PRESETS.map((preset) => {
          const Icon = TRANSITION_ICONS[preset.kind];
          return (
            <OptionTile
              key={preset.kind}
              label={preset.label}
              icon={<Icon size={22} />}
              active={current.kind === preset.kind}
              onClick={() =>
                onSet(preset.kind, preset.duration || (current.duration ?? preset.duration))
              }
            />
          );
        })}
      </div>
      {current.kind !== "none" && (
        <>
          <StudioSlider
            label="Length"
            value={Number(current.duration.toFixed(2))}
            min={0.1}
            max={1}
            step={0.05}
            format={seconds}
            onChange={(v) => onSet(current.kind, v)}
            onCommitStart={group.begin}
            onCommitEnd={group.end}
          />
          <div className="pb-1 pt-2">
            <ActionButton tone="secondary" icon={<Play size={18} />} onClick={onPreview}>
              Play it
            </ActionButton>
          </div>
        </>
      )}
    </StudioSheet>
  );
}

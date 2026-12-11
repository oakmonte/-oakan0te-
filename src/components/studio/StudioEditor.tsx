import { reportExportFailed } from "@/lib/export-report";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Redo2,
  Undo2,
  X,
} from "lucide-react";
import type { Layer } from "@/lib/after-shot-layers";
import { useLockedViewport } from "@/hooks/use-locked-viewport";
import StudioPreview from "@/components/studio/StudioPreview";
import StudioTimeline from "@/components/studio/StudioTimeline";
import { ClipToolbar, PrimaryToolbar } from "@/components/studio/StudioToolbar";
import type { ClipTool, PrimaryTool } from "@/components/studio/StudioToolbar";
import { useFilmstrips, useWaveforms } from "@/components/studio/use-timeline-media";
import {
  AudioClipPanel,
  ClipVolumePanel,
  SpeedPanel,
  TransitionPanel,
} from "@/components/studio/panels/ClipPanels";
import { AdjustPanel, FilterPanel } from "@/components/studio/panels/GradePanels";
import { SoundPanel } from "@/components/studio/panels/SoundPanel";
import { CanvasPanel } from "@/components/studio/panels/CanvasPanel";
import { CoverPanel, type CoverKind } from "@/components/studio/panels/CoverPanel";
import { PanelCancelContext } from "@/components/studio/panel-cancel";
import { CoverPhotoFrame } from "@/components/studio/CoverPhotoFrame";
import { TextPanel } from "@/components/studio/panels/TextPanel";
import { PinPanel } from "@/components/studio/panels/PinPanel";
import { OverlayPanel } from "@/components/studio/panels/OverlayPanel";
import { VoiceoverPanel } from "@/components/studio/panels/VoiceoverPanel";
import { ZoomPanel } from "@/components/studio/panels/ZoomPanel";
import SoundLibrarySheet from "@/components/camera/SoundLibrarySheet";
import { fetchLibraryTrack } from "@/lib/sound-fetch";
import {
  creditFor,
  type LibraryTrack,
  type SoundCredit,
  type SoundKind,
} from "@/lib/sound-library";
import { creditsInMix } from "@/lib/studio/credits";
import { makeClip } from "@/lib/studio/boot";
import { canSplitAt, duplicateAfter, splitAt } from "@/lib/studio/overlay-edit";
import { useStudioProject } from "@/lib/studio/project";
import { usePlayback } from "@/lib/studio/use-playback";
import { exportCover, exportTimeline, outputSize, timelineFps } from "@/lib/studio/export";
import {
  CENTRE_FOCUS,
  bakeCoverPhoto,
  loadCoverPhoto,
  type CoverFocus,
  type CoverPhoto,
} from "@/lib/studio/cover-photo";
import { cachedBeats, clearAudioCache, decodeSourceAudio, estimateBpm } from "@/lib/studio/audio";
import { clearFilmstripCache } from "@/lib/studio/filmstrip";
import { STUDIO_ACCEPT, fileLabel, loadSource } from "@/lib/studio/sources";
import { TIMELINE_HEIGHT, TIMELINE_SHORT_HEIGHT } from "@/lib/studio/layout";
import ConfirmDiscard from "@/components/editor/ConfirmDiscard";
import { HintBubble } from "@/components/editor/OneTimeHint";
import { useOneTimeHint } from "@/hooks/use-one-time-hint";
import {
  TEXT_DEFAULTS,
  clipDuration,
  clipStarts,
  findAspect,
  formatTimecode,
  projectDuration,
  resolveAtTime,
  uid,
  type Adjustments,
  type AudioClip,
  type FitMode,
  type ProductPin,
  type SourceMap,
  type StudioProject,
  type StudioSelection,
  type StudioSource,
  type TimedLayer,
  type TransitionKind,
  type VideoClip,
} from "@/lib/studio/types";

type PanelId =
  | "speed"
  | "volume"
  | "filters"
  | "adjust"
  | "transition"
  | "sound"
  | "text"
  | "overlay"
  | "tags"
  | "canvas"
  | "cover"
  | "audio"
  | "voiceover"
  | "zoom";

/** What a finished edit hands to the screen that opened the studio. */
export type StudioDone = {
  blob: Blob;
  url: string;
  poster?: { blob: Blob; url: string };
  /** Library sounds audible in the video — see credits.ts. */
  credits: SoundCredit[];
  /** Their names, for the post's sound line. */
  soundNames: string[];
  /** Whether the studio laid any sound of its own over the picture. */
  hasOwnAudio: boolean;
};

/** The edit as it stands, offered to the host on the way out. */
export type StudioPark = {
  project: StudioProject;
  sources: SourceMap;
  ownedUrls: string[];
};

// The multi-clip video editor. Two screens open it: the after-shot screen's
// "Edit clips" (create.after-shot.studio), which hands the result back to the
// after-shot screen, and "New video" (create.studio), which goes straight to
// publish. Everything about where the result goes lives in those hosts; this
// is the editor.
export default function StudioEditor({
  initialProject,
  initialSources,
  inheritedLayers,
  onDone,
  onLeave,
  park,
  onChange,
  doneLabel = "Done",
}: {
  initialProject: StudioProject;
  initialSources: SourceMap;
  /** Captions, stickers and drawings the host already has for this video. */
  inheritedLayers?: Layer[];
  onDone: (result: StudioDone) => void | Promise<void>;
  /** Leave without a result: Back, or Discard on the confirmation. */
  onLeave: () => void;
  /** Offered the edit when the editor closes. Returning true takes ownership
   *  of its object URLs, so they aren't revoked — that's how "New video"
   *  keeps the edit alive across a trip to publish and back. */
  park?: (state: StudioPark) => boolean;
  /** Told about every edit, for a host that saves as you go. */
  onChange?: (state: { project: StudioProject; sources: SourceMap }) => void;
  /** "Done" back to the after-shot screen; "Next" on to publish. */
  doneLabel?: string;
}) {
  useLockedViewport();

  // Captions, stickers and drawings made on the after-shot screen come in as
  // ordinary timed layers spanning the whole video, so they're on the
  // timeline, can be trimmed to a stretch of it, and are baked by THIS export.
  // They used to sit over the preview as a read-only overlay and get baked a
  // second time back on the after-shot screen — a second encode of the whole
  // video, and the studio's cover was grabbed without them.
  //
  // The host empties its own copy while the studio has them and puts it back
  // if the studio is left without exporting.
  const [inherited] = useState<Layer[]>(() => inheritedLayers ?? []);
  const [startProject] = useState<StudioProject>(() => {
    if (inherited.length === 0) return initialProject;
    const end = Math.max(0.1, projectDuration(initialProject));
    const timed: TimedLayer[] = inherited.map((layer) => ({
      ...layer,
      startTime: 0,
      endTime: end,
    }));
    return { ...initialProject, layers: [...timed, ...initialProject.layers] };
  });
  const exportedRef = useRef(false);

  const {
    project,
    dispatch,
    undo,
    redo,
    canUndo,
    canRedo,
    beginHistoryGroup,
    endHistoryGroup,
    restore,
  } = useStudioProject(startProject);
  const latestProject = useRef(project);
  latestProject.current = project;
  const parkRef = useRef(park);
  parkRef.current = park;

  const [sources, setSources] = useState<SourceMap>(initialSources);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    onChangeRef.current?.({ project, sources });
  }, [project, sources]);
  const playback = usePlayback(project);
  const [selection, setSelection] = useState<StudioSelection>(null);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [filterPreviewId, setFilterPreviewId] = useState<string | null>(null);
  const [showGuides, setShowGuides] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  const [beatSourceId, setBeatSourceId] = useState<string | null>(null);
  const [beatTimes, setBeatTimes] = useState<number[]>([]);
  const [bpm, setBpm] = useState<number | null>(null);
  const [detecting, setDetecting] = useState(false);

  // Both kinds of cover are kept once made, so switching back to the other
  // is a tap rather than doing it again; `coverUse` says which one goes out.
  // "frame" with no frame picked is the default: the start of the video,
  // which the upload grabs itself (post-upload.ts).
  const [coverUse, setCoverUse] = useState<CoverKind>("frame");
  const [frameCover, setFrameCover] = useState<{ blob: Blob; url: string; time: number } | null>(
    null,
  );
  const [photoCover, setPhotoCover] = useState<CoverPhoto | null>(null);
  const [photoFocus, setPhotoFocus] = useState<CoverFocus>(CENTRE_FOCUS);
  const [coverBusy, setCoverBusy] = useState<CoverKind | null>(null);
  const frameCoverRef = useRef(frameCover);
  frameCoverRef.current = frameCover;
  const photoCoverRef = useRef(photoCover);
  photoCoverRef.current = photoCover;

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Kept apart from `error`, which clears itself: a failed render is the one
  // message here that must still be on screen when the seller looks back, and
  // it comes with a way to try again.
  const [exportError, setExportError] = useState<string | null>(null);
  // What actually failed, shown small under the message: without it a failed
  // export on someone's phone is a dead end nobody can diagnose.
  const [exportDetail, setExportDetail] = useState<string | null>(null);

  // "No beats inside this clip" is worth saying once, not worth parking over the
  // toolbar until something unrelated happens to clear it.
  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(null), 4000);
    return () => window.clearTimeout(timer);
  }, [error]);

  const clipInputRef = useRef<HTMLInputElement>(null);
  const stickerInputRef = useRef<HTMLInputElement>(null);
  const coverPhotoInputRef = useRef<HTMLInputElement>(null);

  const filmstrips = useFilmstrips(sources);
  const waveforms = useWaveforms(sources);

  const duration = projectDuration(project);
  const starts = useMemo(() => clipStarts(project.clips), [project.clips]);

  // Sticker images picked inside the studio are object URLs this screen owns.
  // So are the after-shot's, once an export has baked them into the video —
  // nothing else will ever draw them again. If the studio is left without
  // exporting, those go back to the after-shot screen and stay alive.
  const stickerUrls = useRef<string[]>([]);

  // Every object URL the studio minted is revoked on the way out. The blob handed
  // back to the after-shot screen gets its own fresh URL, so this can't pull the
  // rug from under it.
  //
  // Deferred by a tick on purpose. StrictMode simulates a mount → unmount →
  // mount in dev, so a plain cleanup revokes these BETWEEN the two mounts and the
  // remounted editor is left pointing at dead blob URLs — every <video> stuck at
  // readyState 0 and the filmstrip empty. The remount re-runs this effect and
  // flips mounted back to true before the timeout fires; a real unmount doesn't.
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    // The array itself, filled in as stickers are added; read at unmount.
    const minted = stickerUrls.current;
    return () => {
      mountedRef.current = false;
      const urls = Object.values(sourcesRef.current).map((s) => s.url);
      const coverUrls = [frameCoverRef.current?.url, photoCoverRef.current?.url].filter(
        (url): url is string => !!url,
      );
      setTimeout(() => {
        if (mountedRef.current) return;
        const kept = parkRef.current?.({
          project: latestProject.current,
          sources: sourcesRef.current,
          ownedUrls: [...Object.values(sourcesRef.current).map((s) => s.url), ...minted],
        });
        // The covers are this screen's alone either way: a parked edit keeps
        // the project, not the cover cards.
        for (const url of coverUrls) URL.revokeObjectURL(url);
        if (!kept) {
          for (const url of urls) URL.revokeObjectURL(url);
          for (const url of minted) URL.revokeObjectURL(url);
        }
        if (exportedRef.current) {
          for (const layer of inherited) {
            if (layer.kind === "sticker" && layer.assetUrl.startsWith("blob:")) {
              URL.revokeObjectURL(layer.assetUrl);
            }
          }
        }
        // These are module-level Maps, so they outlive the route unless someone
        // empties them. A decoded 60s stereo AudioBuffer is ~23MB and the
        // filmstrip holds dozens of base64 frames per source — enough, across a
        // few visits to the studio, to get the tab killed on a phone rather
        // than merely slowed down.
        clearAudioCache();
        clearFilmstripCache();
      }, 0);
    };
  }, [inherited]);

  // ---- selection helpers ---------------------------------------------------

  const selectedClip = useMemo(
    () =>
      selection?.kind === "clip"
        ? (project.clips.find((c) => c.id === selection.id) ?? null)
        : null,
    [selection, project.clips],
  );
  const selectedAudio = useMemo(
    () =>
      selection?.kind === "audio"
        ? (project.audio.find((a) => a.id === selection.id) ?? null)
        : null,
    [selection, project.audio],
  );
  const selectedLayer = useMemo(
    () =>
      selection?.kind === "layer"
        ? (project.layers.find((l) => l.id === selection.id) ?? null)
        : null,
    [selection, project.layers],
  );
  const selectedPin = useMemo(
    () =>
      selection?.kind === "pin" ? (project.pins.find((p) => p.id === selection.id) ?? null) : null,
    [selection, project.pins],
  );

  const clipAtPlayhead = resolveAtTime(project.clips, playback.time);
  const targetClip = selectedClip ?? clipAtPlayhead?.clip ?? null;
  const targetSource = targetClip ? sources[targetClip.sourceId] : undefined;
  const canDetach = Boolean(targetSource?.hasAudio) && !targetClip?.audioDetached;

  const layersRef = useRef(project.layers);
  layersRef.current = project.layers;
  const handleSelect = useCallback((next: StudioSelection) => {
    setSelection(next);
    if (!next) return setPanel(null);
    if (next.kind === "audio") setPanel("audio");
    else if (next.kind === "layer") {
      const layer = layersRef.current.find((l) => l.id === next.id);
      setPanel(layer && layer.kind !== "text" ? "overlay" : "text");
    } else if (next.kind === "pin") setPanel("tags");
    else setPanel(null);
  }, []);

  const group = useMemo(
    () => ({ begin: beginHistoryGroup, end: endHistoryGroup }),
    [beginHistoryGroup, endHistoryGroup],
  );

  // A panel's X closes it without keeping what it changed (Diadem,
  // 2026-12-09), so the project -- and which thing was selected, and which
  // cover was in use -- is noted each time a panel opens. Sound and its
  // Voiceover page are one trip: going between them keeps the first note,
  // so X from either puts back everything since Sound opened.
  const panelSnapshot = useRef<{
    project: StudioProject;
    selection: StudioSelection;
    coverUse: CoverKind;
  } | null>(null);
  const lastPanel = useRef<PanelId | null>(null);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const coverUseRef = useRef(coverUse);
  coverUseRef.current = coverUse;
  useEffect(() => {
    const before = lastPanel.current;
    lastPanel.current = panel;
    if (!panel) {
      panelSnapshot.current = null;
      return;
    }
    const sameTrip =
      (before === "sound" && panel === "voiceover") ||
      (before === "voiceover" && panel === "sound");
    if (before === panel || (sameTrip && panelSnapshot.current)) return;
    panelSnapshot.current = {
      project: latestProject.current,
      selection: selectionRef.current,
      coverUse: coverUseRef.current,
    };
  }, [panel]);

  const cancelPanel = useCallback(() => {
    const snap = panelSnapshot.current;
    if (snap) {
      restore(snap.project);
      setSelection(snap.selection);
      setCoverUse(snap.coverUse);
    }
    setFilterPreviewId(null);
    setPanel(null);
  }, [restore]);

  // ---- timeline callbacks (stable — StudioTimeline is memoised) ------------

  const handleTrim = useCallback(
    (clipId: string, edge: "in" | "out", sourceTime: number) => {
      const clip = project.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const source = sources[clip.sourceId];
      const limit = source ? source.duration : Infinity;
      if (edge === "in") {
        dispatch({ type: "trimClip", id: clipId, inPoint: Math.max(0, sourceTime), limit });
      } else {
        dispatch({ type: "trimClip", id: clipId, outPoint: sourceTime, limit });
      }
    },
    [dispatch, project.clips, sources],
  );

  const handleReorder = useCallback(
    (clipId: string, toIndex: number) => dispatch({ type: "reorderClip", id: clipId, toIndex }),
    [dispatch],
  );

  const handleCloseGap = useCallback(
    (clipId: string) => dispatch({ type: "closeGap", id: clipId }),
    [dispatch],
  );

  const handleMoveAudio = useCallback(
    (audioId: string, timelineStart: number, lane: number) =>
      dispatch({ type: "updateAudio", id: audioId, patch: { timelineStart, lane } }),
    [dispatch],
  );

  const handleRetimeOverlay = useCallback(
    (
      kind: "layer" | "pin",
      id: string,
      patch: { startTime?: number; endTime?: number; lane?: number },
    ) =>
      dispatch(
        kind === "layer" ? { type: "updateLayer", id, patch } : { type: "updatePin", id, patch },
      ),
    [dispatch],
  );

  const handleTrimAudio = useCallback(
    (audioId: string, edge: "in" | "out", sourceTime: number) => {
      const audio = project.audio.find((a) => a.id === audioId);
      if (!audio) return;
      const source = sources[audio.sourceId];
      const limit = source ? source.duration : Infinity;
      if (edge === "in") {
        const inPoint = Math.min(Math.max(0, sourceTime), audio.outPoint - 0.1);
        // Trimming the head of a floating clip must not slide the rest of it:
        // the sound that was under the playhead has to stay under the playhead.
        dispatch({
          type: "updateAudio",
          id: audioId,
          patch: {
            inPoint,
            timelineStart: audio.timelineStart + (inPoint - audio.inPoint) / audio.speed,
          },
        });
      } else {
        dispatch({
          type: "updateAudio",
          id: audioId,
          patch: { outPoint: Math.max(audio.inPoint + 0.1, Math.min(limit, sourceTime)) },
        });
      }
    },
    [dispatch, project.audio, sources],
  );

  // What the bake will actually produce. Cheap enough to derive on render, and
  // only read while the export overlay is up.
  const outputSpec = useMemo(
    () => ({ ...outputSize(project, sources), fps: timelineFps(project, sources) }),
    [project, sources],
  );

  const handleAddClips = useCallback(() => clipInputRef.current?.click(), []);
  const handleOpenSound = useCallback(() => setPanel("sound"), []);
  // Music and effects come from the library, never the phone: a sound on a
  // post is Oakmonte distributing it, and only catalogue sounds come with a
  // licence that allows that — see POSTPONED 0.2 and SoundLibrarySheet. The
  // studio used to open a device file picker here.
  const [library, setLibrary] = useState<SoundKind | null>(null);
  const [soundLoading, setSoundLoading] = useState(false);
  const handleAddMusic = useCallback(() => setLibrary("music"), []);
  const handleAddEffect = useCallback(() => setLibrary("sfx"), []);

  /** A recorded take, as a voiceover chip where recording began. */
  const addVoiceover = useCallback(
    async (blob: Blob, startTime: number) => {
      try {
        const source = await loadSource(blob, "Voiceover");
        setSources((prev) => ({ ...prev, [source.id]: source }));
        dispatch({
          type: "addAudio",
          clip: {
            id: uid("audio"),
            sourceId: source.id,
            kind: "voiceover",
            label: "Voiceover",
            timelineStart: startTime,
            inPoint: 0,
            outPoint: source.duration,
            speed: 1,
            volume: 1,
            muted: false,
            fadeIn: 0.05,
            fadeOut: 0.1,
          },
        });
      } catch (err) {
        console.error("Studio: could not add voiceover", err);
        setError("Couldn't use that recording. Try again.");
      }
    },
    [dispatch],
  );

  /** A library pick, downloaded and dropped at the playhead with its credit
   *  on the source, so the export can say what the video contains. */
  const addLibrarySound = useCallback(
    async (track: LibraryTrack, kind: SoundKind) => {
      setSoundLoading(true);
      setError(null);
      try {
        const file = await fetchLibraryTrack(track);
        const loaded = await loadSource(file, track.title);
        const source = { ...loaded, credit: creditFor(track) };
        const timelineEnd = projectDuration(project);
        const effect = kind === "sfx";
        setSources((prev) => ({ ...prev, [source.id]: source }));
        dispatch({
          type: "addAudio",
          clip: {
            id: uid("audio"),
            sourceId: source.id,
            kind: effect ? "sfx" : "music",
            label: track.title,
            timelineStart: Math.min(playback.timeRef.current, timelineEnd),
            inPoint: 0,
            outPoint: source.duration,
            speed: 1,
            // Music sits under the clips, where a seller talking about the
            // fit can still be heard; an effect is the moment, at full level
            // and with no fade-in to blunt its attack.
            volume: effect ? 1 : 0.8,
            muted: false,
            fadeIn: effect ? 0 : 0.15,
            fadeOut: effect ? 0.05 : 0.4,
          },
        });
      } catch (err) {
        console.error("Studio: could not add library sound", err);
        setError("Couldn't get that sound. Check your connection and try another.");
      } finally {
        setSoundLoading(false);
      }
    },
    [dispatch, playback.timeRef, project],
  );

  const handleToggleMasterMute = useCallback(
    () => dispatch({ type: "toggleMasterMute" }),
    [dispatch],
  );

  // "Play it" on the transition panel: a second either side of the cut, then
  // stop, so the seller sees the transition instead of imagining it.
  const previewTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (previewTimer.current) window.clearTimeout(previewTimer.current);
    },
    [],
  );
  const previewCut = useCallback(
    (clipId: string) => {
      const index = project.clips.findIndex((c) => c.id === clipId);
      if (index <= 0) return;
      const cut = starts[index];
      const from = Math.max(0, cut - 1);
      if (previewTimer.current) window.clearTimeout(previewTimer.current);
      playback.seek(from);
      playback.play();
      previewTimer.current = window.setTimeout(
        () => {
          previewTimer.current = null;
          playback.pause();
        },
        (cut - from + 1) * 1000,
      );
    },
    [playback, project.clips, starts],
  );

  const handleOpenTransition = useCallback((clipId: string) => {
    setSelection({ kind: "clip", id: clipId });
    setPanel("transition");
  }, []);

  /** Gallery pictures dropped on the frame from the playhead to the end of
   *  the video, each on a free sticker lane. Slightly above centre so it
   *  doesn't land exactly on a caption. */
  const handleStickerFiles = useCallback(
    (files: FileList | null) => {
      if (!files) return;
      const end = Math.max(0.1, projectDuration(project));
      const now = playback.timeRef.current;
      // From the start when the playhead is parked at (or near) the end, or
      // the sticker would be a sliver nobody can see.
      const start = now > end - 0.5 ? 0 : now;
      let lastId: string | null = null;
      for (const file of Array.from(files)) {
        if (!file.type.startsWith("image/")) continue;
        const url = URL.createObjectURL(file);
        stickerUrls.current.push(url);
        const layer: TimedLayer = {
          id: uid("layer"),
          kind: "sticker",
          assetUrl: url,
          x: 0.5,
          y: 0.42,
          scale: 1,
          rotation: 0,
          zIndex: 0,
          startTime: start,
          endTime: end,
        };
        dispatch({ type: "addLayer", layer });
        lastId = layer.id;
      }
      if (lastId) {
        setSelection({ kind: "layer", id: lastId });
        setPanel("overlay");
      }
    },
    [dispatch, playback.timeRef, project],
  );

  // Split and duplicate for captions, stickers, drawings and pins. A split is
  // two reducer actions, grouped so one undo puts the item back whole.
  const splitLayer = (layer: TimedLayer) => {
    const halves = splitAt(layer, playback.timeRef.current, uid("layer"));
    if (!halves) return;
    beginHistoryGroup();
    dispatch({ type: "updateLayer", id: layer.id, patch: { endTime: halves[0].endTime } });
    dispatch({ type: "addLayer", layer: { ...halves[1], lane: undefined } });
    endHistoryGroup();
    setSelection({ kind: "layer", id: halves[1].id });
  };
  const duplicateLayer = (layer: TimedLayer) => {
    const copy = duplicateAfter(layer, uid("layer"), projectDuration(project));
    dispatch({ type: "addLayer", layer: copy });
    setSelection({ kind: "layer", id: copy.id });
  };
  const splitPin = (pin: ProductPin) => {
    const halves = splitAt(pin, playback.timeRef.current, uid("pin"));
    if (!halves) return;
    beginHistoryGroup();
    dispatch({ type: "updatePin", id: pin.id, patch: { endTime: halves[0].endTime } });
    dispatch({ type: "addPin", pin: { ...halves[1], lane: undefined } });
    endHistoryGroup();
    setSelection({ kind: "pin", id: halves[1].id });
  };
  const duplicatePin = (pin: ProductPin) => {
    const copy = duplicateAfter(pin, uid("pin"), projectDuration(project));
    dispatch({ type: "addPin", pin: copy });
    setSelection({ kind: "pin", id: copy.id });
  };

  const handleUpdateLayer = useCallback(
    (id: string, patch: Partial<TimedLayer>) => dispatch({ type: "updateLayer", id, patch }),
    [dispatch],
  );

  const handleUpdatePin = useCallback(
    (id: string, patch: Partial<ProductPin>) => dispatch({ type: "updatePin", id, patch }),
    [dispatch],
  );

  // ---- gallery ------------------------------------------------------------

  const ingest = useCallback(
    async (files: FileList | null, as: "clip" | "audio") => {
      if (!files || files.length === 0) return;
      setError(null);
      const added: StudioSource[] = [];
      const clips: VideoClip[] = [];
      const audioClips: AudioClip[] = [];
      const timelineEnd = projectDuration(project);

      for (const file of Array.from(files)) {
        try {
          const source = await loadSource(file, fileLabel(file));
          added.push(source);
          if (as === "clip" && source.kind !== "audio") {
            clips.push(makeClip(source));
          } else if (source.hasAudio) {
            audioClips.push({
              id: uid("audio"),
              sourceId: source.id,
              kind: "music",
              label: source.name,
              // Dropped at the playhead, which is where you were looking — not at
              // zero, which is almost never where you want a track to start.
              timelineStart: Math.min(playback.timeRef.current, timelineEnd),
              inPoint: 0,
              outPoint: source.duration,
              speed: 1,
              volume: 0.8,
              muted: false,
              fadeIn: 0.15,
              fadeOut: 0.4,
            });
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : `Could not add ${file.name}`);
        }
      }

      if (added.length === 0) return;
      setSources((prev) => {
        const next = { ...prev };
        for (const source of added) next[source.id] = source;
        return next;
      });
      if (clips.length) dispatch({ type: "addClips", clips });
      for (const audio of audioClips) dispatch({ type: "addAudio", clip: audio });
    },
    [dispatch, playback.timeRef, project],
  );

  // ---- beats --------------------------------------------------------------

  const detectBeats = useCallback(async () => {
    // Prefer a real music track; fall back to whatever the clip under the
    // playhead is carrying.
    const candidate =
      project.audio.map((a) => sources[a.sourceId]).find((s) => s?.hasAudio) ??
      (targetSource?.hasAudio ? targetSource : undefined);
    if (!candidate) {
      setError("Nothing with sound to analyse yet");
      return;
    }
    setDetecting(true);
    setError(null);
    try {
      const buffer = await decodeSourceAudio(candidate);
      if (!buffer) {
        setError("Could not read that audio");
        return;
      }
      const found = cachedBeats(candidate.id, buffer);
      setBeatSourceId(candidate.id);
      setBeatTimes(found);
      setBpm(estimateBpm(found));
    } finally {
      setDetecting(false);
    }
  }, [project.audio, sources, targetSource]);

  /** Beat positions live in SOURCE time; the markers and the auto-cut need them
   *  in timeline time, which depends on where every clip using that source sits
   *  and how fast it is running. */
  const beatsOnTimeline = useMemo(() => {
    if (!beatSourceId || beatTimes.length === 0) return [];
    const out: number[] = [];
    project.clips.forEach((clip, index) => {
      if (clip.sourceId !== beatSourceId || clip.audioDetached) return;
      for (const t of beatTimes) {
        if (t < clip.inPoint || t > clip.outPoint) continue;
        out.push(starts[index] + (t - clip.inPoint) / clip.speed);
      }
    });
    for (const audio of project.audio) {
      if (audio.sourceId !== beatSourceId) continue;
      for (const t of beatTimes) {
        if (t < audio.inPoint || t > audio.outPoint) continue;
        out.push(audio.timelineStart + (t - audio.inPoint) / audio.speed);
      }
    }
    return out.sort((a, b) => a - b);
  }, [beatSourceId, beatTimes, project.clips, project.audio, starts]);

  const cutToBeats = useCallback(() => {
    const at = resolveAtTime(project.clips, playback.timeRef.current);
    if (!at) return;
    const inside = beatsOnTimeline.filter((t) => t > at.start + 0.15 && t < at.end - 0.15);
    if (inside.length === 0) {
      setError("No beats inside this clip");
      return;
    }
    // One undo step for the whole run — a dozen separate splits would take a
    // dozen taps to walk back.
    beginHistoryGroup();
    for (const t of inside) dispatch({ type: "splitAt", time: t });
    endHistoryGroup();
  }, [
    beatsOnTimeline,
    beginHistoryGroup,
    dispatch,
    endHistoryGroup,
    project.clips,
    playback.timeRef,
  ]);

  // ---- cover --------------------------------------------------------------

  // The frame on the preview, baked through the same grade and overlays as
  // the video. Baked now rather than at export, so the card shows exactly
  // what will go out: a trim made afterwards would put a different moment
  // at the same timeline time.
  const takeFrameCover = useCallback(async () => {
    playback.pause();
    setCoverBusy("frame");
    setError(null);
    try {
      const time = playback.timeRef.current;
      const blob = await exportCover(project, sources, time);
      const old = frameCoverRef.current;
      if (old) URL.revokeObjectURL(old.url);
      setFrameCover({ blob, url: URL.createObjectURL(blob), time });
      setCoverUse("frame");
      dispatch({ type: "setCoverTime", time });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't use that frame. Try another.");
    } finally {
      setCoverBusy(null);
    }
  }, [dispatch, playback, project, sources]);

  const pickCoverPhoto = useCallback(
    async (file: File) => {
      playback.pause();
      setCoverBusy("photo");
      setError(null);
      try {
        const photo = await loadCoverPhoto(file);
        const old = photoCoverRef.current;
        if (old) URL.revokeObjectURL(old.url);
        setPhotoCover(photo);
        setPhotoFocus(CENTRE_FOCUS);
        setCoverUse("photo");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn't open that photo. Try another one.");
      } finally {
        setCoverBusy(null);
      }
    },
    [playback],
  );

  const selectFrameCover = useCallback(() => {
    setCoverUse("frame");
    // Back on the frame they picked, so the preview shows it.
    const frame = frameCoverRef.current;
    if (frame) {
      playback.pause();
      playback.seek(frame.time);
    }
  }, [playback]);

  const selectPhotoCover = useCallback(() => {
    playback.pause();
    setCoverUse("photo");
  }, [playback]);

  // ---- export -------------------------------------------------------------

  const handleExport = useCallback(async () => {
    playback.pause();
    setExporting(true);
    setProgress(0);
    setError(null);
    setExportError(null);
    setExportDetail(null);
    let stage = "encode";
    try {
      const blob = await exportTimeline(project, sources, setProgress);
      stage = "cover";
      let coverBlob: Blob | null = null;
      if (coverUse === "photo" && photoCover) {
        // Cropped now, to the frame the video actually came out at — the
        // Canvas shape may have changed since the photo was picked.
        try {
          const { width, height } = outputSize(project, sources);
          coverBlob = await bakeCoverPhoto(photoCover, photoFocus, width, height);
        } catch (err) {
          // Never worth failing the video over: the photo uncropped is still
          // the seller's chosen cover.
          console.error("Studio: cover photo crop failed", err);
          coverBlob = photoCover.blob;
        }
      } else if (coverUse === "frame" && frameCover) {
        coverBlob = frameCover.blob;
      }
      stage = "handoff";
      const url = URL.createObjectURL(blob);
      const poster = coverBlob
        ? { blob: coverBlob, url: URL.createObjectURL(coverBlob) }
        : undefined;
      const credits = creditsInMix(project, sources);
      const soundNames = project.audio
        .filter((a) => sources[a.sourceId]?.credit)
        .map((a) => a.label)
        .filter((label, i, all) => all.indexOf(label) === i);
      exportedRef.current = true;
      await onDone({
        blob,
        url,
        poster,
        credits,
        soundNames,
        hasOwnAudio: project.audio.length > 0,
      });
    } catch (err) {
      console.error("Studio export failed:", stage, err);
      reportExportFailed(err, {
        where: "studio",
        stage,
        extra: {
          clips: project.clips.length,
          audio_tracks: project.audio.length,
          layers: project.layers.length,
          seconds: Math.round(projectDuration(project)),
        },
      });
      setExportError("Couldn't make your video.");
      // Safari's TypeErrors say only "Type error"; the top of the stack names
      // the call that threw.
      const where =
        err instanceof Error && err.stack
          ? err.stack.split("\n").slice(0, 2).join(" | ").slice(0, 220)
          : "";
      setExportDetail(
        `${stage}: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}${where ? ` @ ${where}` : ""}`,
      );
    } finally {
      setExporting(false);
    }
  }, [coverUse, frameCover, onDone, photoCover, photoFocus, playback, project, sources]);

  // Leaving throws the whole edit away: the project is in memory only, so a
  // mis-tapped chevron on a six-clip cut is unrecoverable. Anything more than
  // the clip you walked in with earns a confirmation.
  const [confirmBack, setConfirmBack] = useState(false);
  const hasWork =
    project.clips.length > 1 ||
    project.audio.length > 0 ||
    project.layers.length > inherited.length ||
    project.pins.length > 0 ||
    frameCover !== null ||
    photoCover !== null ||
    canUndo;

  // The two timeline gestures nothing on screen shows. Waits for a second clip,
  // because that is the first moment either of them is worth knowing.
  const [gestureHint, dismissGestureHint] = useOneTimeHint(
    "studio-timeline-gestures",
    project.clips.length > 1,
  );

  const handleBack = useCallback(() => {
    playback.pause();
    if (hasWork) setConfirmBack(true);
    else onLeave();
  }, [hasWork, onLeave, playback]);

  // ---- toolbar routing ----------------------------------------------------

  const handlePrimary = useCallback(
    (tool: PrimaryTool) => {
      if (tool === "sticker") {
        stickerInputRef.current?.click();
        return;
      }
      if (tool === "edit") {
        // The clip under the playhead — or, when the playhead is parked in a
        // gap, the nearest one. Doing nothing there left Edit looking broken.
        const now = playback.timeRef.current;
        const at = resolveAtTime(project.clips, now);
        let clip = at?.clip ?? null;
        if (!clip && project.clips.length > 0) {
          let best = Infinity;
          project.clips.forEach((c, i) => {
            const start = starts[i];
            const end = start + clipDuration(c);
            const distance = now < start ? start - now : Math.max(0, now - end);
            if (distance < best) {
              best = distance;
              clip = c;
            }
          });
        }
        if (clip) setSelection({ kind: "clip", id: clip.id });
        setPanel(null);
        return;
      }
      if (tool === "text") setSelection(null);
      if (tool === "tags") setSelection(null);
      setPanel(tool === "sound" ? "sound" : tool);
    },
    [playback.timeRef, project.clips, starts],
  );

  const handleClipTool = useCallback(
    (tool: ClipTool) => {
      const clip = selectedClip;
      if (!clip) return;
      switch (tool) {
        case "split":
          dispatch({ type: "splitAt", time: playback.timeRef.current });
          break;
        case "separate":
          dispatch({ type: "detachAudio", id: clip.id });
          break;
        case "moveLeft":
          dispatch({ type: "moveClip", id: clip.id, delta: -1 });
          break;
        case "moveRight":
          dispatch({ type: "moveClip", id: clip.id, delta: 1 });
          break;
        case "duplicate":
          dispatch({ type: "duplicateClip", id: clip.id });
          break;
        case "delete":
          dispatch({ type: "deleteClip", id: clip.id });
          setSelection(null);
          break;
        default: {
          // Grading a clip you cannot see is guesswork, so step into it first.
          // Selecting doesn't move the playhead (that would fight scrubbing),
          // but opening a panel scoped to one clip has to put it on screen.
          const index = project.clips.findIndex((c) => c.id === clip.id);
          if (index >= 0) {
            const start = starts[index];
            const end = start + clipDuration(clip);
            const now = playback.timeRef.current;
            if (now < start || now >= end) playback.seek(start + Math.min(0.05, (end - start) / 2));
          }
          setPanel(tool);
        }
      }
    },
    [dispatch, playback, project.clips, selectedClip, starts],
  );

  // ---- render -------------------------------------------------------------

  const bottom = () => {
    if (panel === "speed") {
      return (
        <SpeedPanel
          clip={targetClip}
          group={group}
          onSpeed={(speed) =>
            targetClip && dispatch({ type: "setSpeed", id: targetClip.id, speed })
          }
          onRevealRamp={() => dispatch({ type: "revealRamp", time: playback.timeRef.current })}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "zoom") {
      return (
        <ZoomPanel
          clip={targetClip}
          onZoom={(zoom) => targetClip && dispatch({ type: "setZoom", id: targetClip.id, zoom })}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "volume") {
      return (
        <ClipVolumePanel
          clip={targetClip}
          group={group}
          canDetach={Boolean(targetSource?.hasAudio)}
          onVolume={(volume) =>
            targetClip && dispatch({ type: "setVolume", id: targetClip.id, volume })
          }
          onToggleMute={() => targetClip && dispatch({ type: "toggleClipMute", id: targetClip.id })}
          onDetach={() => targetClip && dispatch({ type: "detachAudio", id: targetClip.id })}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "audio" && selectedAudio) {
      return (
        <AudioClipPanel
          audio={selectedAudio}
          currentTime={playback.time}
          group={group}
          onPatch={(patch) => dispatch({ type: "updateAudio", id: selectedAudio.id, patch })}
          onDelete={() => {
            dispatch({ type: "deleteAudio", id: selectedAudio.id });
            setSelection(null);
            setPanel(null);
          }}
          onReattach={() => {
            dispatch({ type: "reattachAudio", audioId: selectedAudio.id });
            setSelection(null);
            setPanel(null);
          }}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "filters") {
      return (
        <FilterPanel
          clip={targetClip}
          canApplyAll={project.clips.length > 1}
          onPick={(filterId) =>
            targetClip && dispatch({ type: "setFilter", id: targetClip.id, filterId })
          }
          onPreview={setFilterPreviewId}
          onApplyAll={(filterId) => dispatch({ type: "setFilter", id: "", filterId, all: true })}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "adjust") {
      return (
        <AdjustPanel
          clip={targetClip}
          canApplyAll={project.clips.length > 1}
          group={group}
          onChange={(adjustments: Adjustments) =>
            targetClip && dispatch({ type: "setAdjustments", id: targetClip.id, adjustments })
          }
          onApplyAll={(adjustments) =>
            dispatch({ type: "setAdjustments", id: "", adjustments, all: true })
          }
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "transition") {
      return (
        <TransitionPanel
          clip={selectedClip}
          group={group}
          onSet={(kind, transitionDuration) =>
            selectedClip &&
            dispatch({
              type: "setTransition",
              id: selectedClip.id,
              transition: { kind: kind as TransitionKind, duration: transitionDuration },
            })
          }
          onPreview={() => selectedClip && previewCut(selectedClip.id)}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "sound") {
      return (
        <SoundPanel
          clip={targetClip}
          canDetach={canDetach}
          onAddMusic={handleAddMusic}
          onAddEffect={handleAddEffect}
          onVoiceover={() => setPanel("voiceover")}
          loading={soundLoading}
          onDetach={() => targetClip && dispatch({ type: "detachAudio", id: targetClip.id })}
          onDetectBeats={detectBeats}
          onCutToBeats={cutToBeats}
          beatCount={beatsOnTimeline.length}
          bpm={bpm}
          detecting={detecting}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "voiceover") {
      return (
        <VoiceoverPanel
          playing={playback.playing}
          currentTime={playback.time}
          onStart={() => {
            playback.setSilenced(true);
            playback.play();
          }}
          onStop={() => {
            playback.pause();
            playback.setSilenced(false);
          }}
          onRecorded={(blob, startTime) => void addVoiceover(blob, startTime)}
          onDone={() => setPanel("sound")}
        />
      );
    }
    if (panel === "overlay") {
      return (
        <OverlayPanel
          layer={selectedLayer}
          currentTime={playback.time}
          onPatch={(patch) => selectedLayer && handleUpdateLayer(selectedLayer.id, patch)}
          canSplit={!!selectedLayer && canSplitAt(selectedLayer, playback.time)}
          onSplit={() => selectedLayer && splitLayer(selectedLayer)}
          onDuplicate={() => selectedLayer && duplicateLayer(selectedLayer)}
          onDelete={() => {
            if (!selectedLayer) return;
            dispatch({ type: "deleteLayer", id: selectedLayer.id });
            setSelection(null);
            setPanel(null);
          }}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "text") {
      return (
        <TextPanel
          layer={selectedLayer}
          currentTime={playback.time}
          onAdd={(content) => {
            const start = playback.timeRef.current;
            const layer: TimedLayer = {
              ...TEXT_DEFAULTS,
              id: uid("layer"),
              kind: "text",
              content,
              startTime: start,
              endTime: Math.min(duration, start + 2.5),
            };
            dispatch({ type: "addLayer", layer });
            setSelection({ kind: "layer", id: layer.id });
          }}
          onPatch={(patch) => selectedLayer && handleUpdateLayer(selectedLayer.id, patch)}
          canSplit={!!selectedLayer && canSplitAt(selectedLayer, playback.time)}
          onSplit={() => selectedLayer && splitLayer(selectedLayer)}
          onDuplicate={() => selectedLayer && duplicateLayer(selectedLayer)}
          onDelete={() => {
            if (!selectedLayer) return;
            dispatch({ type: "deleteLayer", id: selectedLayer.id });
            setSelection(null);
          }}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "tags") {
      return (
        <PinPanel
          pin={selectedPin}
          currentTime={playback.time}
          onAdd={(title, price) => {
            const start = playback.timeRef.current;
            const pin: ProductPin = {
              id: uid("pin"),
              title,
              price,
              x: 0.32,
              y: 0.52,
              startTime: start,
              endTime: Math.min(duration, start + 3),
              side: "right",
            };
            dispatch({ type: "addPin", pin });
            setSelection({ kind: "pin", id: pin.id });
          }}
          onPatch={(patch) => selectedPin && handleUpdatePin(selectedPin.id, patch)}
          canSplit={!!selectedPin && canSplitAt(selectedPin, playback.time)}
          onSplit={() => selectedPin && splitPin(selectedPin)}
          onDuplicate={() => selectedPin && duplicatePin(selectedPin)}
          onDelete={() => {
            if (!selectedPin) return;
            dispatch({ type: "deletePin", id: selectedPin.id });
            setSelection(null);
          }}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "canvas") {
      return (
        <CanvasPanel
          project={project}
          onAspect={(aspectId) => dispatch({ type: "setAspect", aspectId })}
          onFitMode={(fitMode: FitMode) => dispatch({ type: "setFitMode", fitMode })}
          showGuides={showGuides}
          onToggleGuides={() => setShowGuides((v) => !v)}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (panel === "cover") {
      return (
        <CoverPanel
          aspect={findAspect(project.aspectId).ratio}
          using={coverUse}
          frameUrl={frameCover?.url ?? null}
          frameIsHere={!!frameCover && Math.abs(playback.time - frameCover.time) < 0.02}
          photoUrl={photoCover?.url ?? null}
          photoFocus={photoFocus}
          busy={coverBusy}
          onUseFrame={() => void takeFrameCover()}
          onSelectFrame={selectFrameCover}
          onChoosePhoto={() => coverPhotoInputRef.current?.click()}
          onSelectPhoto={selectPhotoCover}
          onDone={() => setPanel(null)}
        />
      );
    }
    if (selection?.kind === "clip") {
      return (
        <ClipToolbar
          onPick={handleClipTool}
          onDone={() => setSelection(null)}
          canDetach={canDetach}
          canDelete={project.clips.length > 1}
          isFirstClip={project.clips[0]?.id === selection.id}
          canMoveLeft={project.clips.findIndex((c) => c.id === selection.id) > 0}
          canMoveRight={
            project.clips.findIndex((c) => c.id === selection.id) < project.clips.length - 1
          }
        />
      );
    }
    return <PrimaryToolbar onPick={handlePrimary} />;
  };

  return (
    <div
      className="fixed inset-0 flex flex-col overflow-hidden bg-black text-white"
      style={{ fontFamily: "'SF Pro', system-ui, sans-serif" }}
    >
      <header
        className="flex shrink-0 items-center justify-between px-4"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 10px)", paddingBottom: 8 }}
      >
        <button
          onClick={handleBack}
          aria-label="Back"
          className="flex h-11 w-11 items-center justify-center rounded-full transition-transform active:scale-90"
          style={{ background: "rgba(255,255,255,0.10)" }}
        >
          <ChevronLeft size={20} />
        </button>

        <span className="text-[15px] font-semibold">Edit clips</span>

        {/* Says what it does. It was a bare red arrow, which read as "next
            step" — it renders the cut and hands it back to the editor you
            came from. */}
        <button
          onClick={handleExport}
          disabled={exporting}
          aria-label={doneLabel === "Done" ? "Done editing clips" : "Continue to publish"}
          className="flex h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--oak-action)] px-4 text-[13px] font-semibold transition-transform active:scale-90 disabled:opacity-60"
        >
          {exporting ? <Loader2 size={18} className="animate-spin" /> : <span>{doneLabel}</span>}
        </button>
      </header>

      <StudioPreview
        project={project}
        sources={sources}
        playback={playback}
        selection={selection}
        onSelect={handleSelect}
        onUpdateLayer={handleUpdateLayer}
        onUpdatePin={handleUpdatePin}
        showGuides={showGuides}
        filterPreviewId={filterPreviewId}
        gradeClipId={targetClip?.id ?? null}
        cover={
          // Paused only: pressing play is how they look back at the video.
          panel === "cover" && coverUse === "photo" && photoCover && !playback.playing ? (
            <CoverPhotoFrame
              photo={photoCover}
              focus={photoFocus}
              aspect={findAspect(project.aspectId).ratio}
              onFocus={setPhotoFocus}
            />
          ) : null
        }
      />

      {/* Transport row — timecode, play, history, fullscreen. In fullscreen it's
          the last row on screen, so it keeps clear of the home indicator. */}
      <div
        className="flex shrink-0 items-center px-2 py-0.5"
        style={
          fullscreen ? { paddingBottom: "calc(env(safe-area-inset-bottom) + 20px)" } : undefined
        }
      >
        <span className="w-[132px] pl-1 text-[14px] font-medium tabular-nums">
          <span className="text-white">{formatTimecode(playback.time)}</span>
          <span className="text-white/65"> / {formatTimecode(duration)}</span>
        </span>

        <div className="flex flex-1 justify-center">
          <button
            onClick={playback.toggle}
            aria-label={playback.playing ? "Pause" : "Play"}
            className="flex h-11 w-11 items-center justify-center active:scale-90"
          >
            {playback.playing ? <Pause size={20} fill="#fff" /> : <Play size={20} fill="#fff" />}
          </button>
        </div>

        {/* Each a full 44px square, side by side with no gap: at 18px glyphs
            12px apart, a thumb meant for Undo landed on Redo. */}
        <div className="flex w-[132px] items-center justify-end">
          <button
            onClick={undo}
            disabled={!canUndo}
            aria-label="Undo"
            className="flex h-11 w-11 items-center justify-center active:scale-90 disabled:opacity-25"
          >
            <Undo2 size={18} />
          </button>
          <button
            onClick={redo}
            disabled={!canRedo}
            aria-label="Redo"
            className="flex h-11 w-11 items-center justify-center active:scale-90 disabled:opacity-25"
          >
            <Redo2 size={18} />
          </button>
          <button
            onClick={() => setFullscreen((v) => !v)}
            aria-label={fullscreen ? "Exit full screen" : "Full screen"}
            className="flex h-11 w-11 items-center justify-center active:scale-90"
          >
            {fullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
        </div>
      </div>

      {!fullscreen && (
        <div
          className="shrink-0"
          style={{ minHeight: panel ? TIMELINE_SHORT_HEIGHT : TIMELINE_HEIGHT }}
        >
          <StudioTimeline
            project={project}
            sources={sources}
            timeRef={playback.timeRef}
            subscribe={playback.subscribe}
            seek={playback.seek}
            pause={playback.pause}
            selection={selection}
            onSelect={handleSelect}
            filmstrips={filmstrips}
            waveforms={waveforms}
            beats={beatsOnTimeline}
            onTrim={handleTrim}
            onReorder={handleReorder}
            onCloseGap={handleCloseGap}
            onMoveAudio={handleMoveAudio}
            onRetimeOverlay={handleRetimeOverlay}
            onTrimAudio={handleTrimAudio}
            onAddClips={handleAddClips}
            onAddSound={handleOpenSound}
            short={panel !== null}
            onToggleMasterMute={handleToggleMasterMute}
            onOpenTransition={handleOpenTransition}
            beginHistoryGroup={beginHistoryGroup}
            endHistoryGroup={endHistoryGroup}
          />
        </div>
      )}

      {!fullscreen && (
        <div
          className="shrink-0"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 14px)" }}
        >
          <PanelCancelContext.Provider value={panel ? cancelPanel : null}>
            {bottom()}
          </PanelCancelContext.Provider>
        </div>
      )}

      {error && (
        <div
          role="status"
          className="pointer-events-none absolute inset-x-6 bottom-28 z-40 rounded-2xl bg-black/90 px-4 py-3"
        >
          <p className="text-center text-[15px] leading-snug text-red-300">{error}</p>
        </div>
      )}

      {gestureHint && (
        <div
          className="pointer-events-none absolute inset-x-0 z-30 flex justify-center px-4"
          style={{ top: "calc(env(safe-area-inset-top) + 64px)" }}
        >
          <HintBubble onDismiss={dismissGestureHint}>
            Hold a clip to move it. Tap one to edit it. Pinch the timeline to zoom.
          </HintBubble>
        </div>
      )}

      {exportError && !exporting && (
        <div
          role="alert"
          className="absolute inset-x-4 bottom-28 z-40 flex items-center gap-3 rounded-xl bg-black/90 py-2 pl-4 pr-2"
        >
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-red-300">{exportError}</p>
            {exportDetail && (
              <p className="mt-0.5 select-text break-words text-[11px] leading-snug text-white/45">
                {exportDetail}
              </p>
            )}
          </div>
          <button
            onClick={() => void handleExport()}
            className="h-11 shrink-0 rounded-full bg-white px-4 text-[15px] font-semibold text-black active:scale-95"
          >
            Try again
          </button>
          <button
            onClick={() => setExportError(null)}
            aria-label="Dismiss"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/80 active:scale-90"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {confirmBack && (
        <ConfirmDiscard
          message="Discard these clip edits? They aren't saved anywhere."
          onKeep={() => setConfirmBack(false)}
          onDiscard={onLeave}
        />
      )}

      {exporting && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80">
          <span className="text-[17px] font-semibold">
            Making your video… {Math.round(progress * 100)}%
          </span>
          <div className="h-1.5 w-52 overflow-hidden rounded-full bg-white/20">
            <div
              className="h-full bg-white transition-[width] duration-150"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
          {/* Both numbers are measured from the footage rather than fixed, and a
              seller who shot at 60 has no other way to know they kept it. */}
          <span className="text-[14px] tabular-nums text-white/70">
            {outputSpec.width}×{outputSpec.height} · {outputSpec.fps}fps
          </span>
        </div>
      )}

      <input
        ref={clipInputRef}
        type="file"
        accept={STUDIO_ACCEPT}
        multiple
        className="hidden"
        onChange={(e) => {
          void ingest(e.target.files, "clip");
          e.target.value = "";
        }}
      />
      {/* Several at once, like the after-shot picker: three stickers shouldn't
          mean opening the gallery three times. */}
      <input
        ref={stickerInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          handleStickerFiles(e.target.files);
          e.target.value = "";
        }}
      />
      {/* The seller's own cover. The same plain image input as the stickers:
          a WebView hands it to the phone's own photo picker (WKWebView on iOS,
          Capacitor's file chooser on Android), so it works in the app too. */}
      <input
        ref={coverPhotoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void pickCoverPhoto(file);
        }}
      />
      <SoundLibrarySheet
        open={library !== null}
        withEffects
        initialKind={library ?? "music"}
        onClose={() => setLibrary(null)}
        onPick={(track, kind) => void addLibrarySound(track, kind)}
      />
    </div>
  );
}

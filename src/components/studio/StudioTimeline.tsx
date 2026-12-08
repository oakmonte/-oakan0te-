import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  Music2,
  Plus,
  Volume2,
  VolumeX,
  Type as TypeIcon,
  PenLine,
  Sparkles,
  Sticker as StickerIcon,
  Tag,
  Unlink,
  X,
} from "lucide-react";
import { tilesForRange, type FilmstripFrame } from "@/lib/studio/filmstrip";
import { peaksForRange } from "./use-timeline-media";
import {
  AUDIO_TRACK_H,
  CLIP_GAP,
  DEFAULT_PPS,
  HANDLE_W,
  LAYER_TRACK_H,
  LONG_PRESS_MS,
  MAX_PPS,
  MAX_TILES_PER_CLIP,
  MIN_PPS,
  MIN_TICK_PX,
  RULER_H,
  RULER_STEPS,
  TAP_SLOP,
  TILE_W,
  TIMELINE_HEIGHT,
  TIMELINE_SHORT_HEIGHT,
  TRACK_GAP,
  TRACK_TOP_PAD,
  VIDEO_TRACK_CENTER,
  VIDEO_TRACK_H,
  LANE_GAP,
  laneTop,
  timelineLayout,
  type TrackKind,
} from "@/lib/studio/layout";
import { isTextLayer, laneCount, placeLane } from "@/lib/studio/lanes";
import { SNAP_PX, snapSpan, snapTime } from "@/lib/studio/snap";
import {
  audioDuration,
  clipDuration,
  clipStarts,
  formatTimecode,
  projectDuration,
  timelineExtent,
  type AudioClip,
  type SourceMap,
  type StudioProject,
  type StudioSelection,
  type TimedLayer,
  type VideoClip,
} from "@/lib/studio/types";

/** The shortest a caption, sticker or pin can be trimmed to. */
const MIN_OVERLAY_SECONDS = 0.3;
/** A clip's width while the track is in reorder mode: square, the track's
 *  own height, whatever the clip's duration. */
const SQUARE = VIDEO_TRACK_H;
/** Near either edge a held clip scrolls the strip. */
const EDGE_ZONE = 48;
const EDGE_SPEED = 7;

// The reference's timeline, rebuilt: a playhead welded to the centre of the
// screen with the tracks scrolling underneath it.
//
// That inversion is the whole reason this reads as an editor rather than a
// slider. Position is expressed as scrollLeft, so the browser's own momentum
// scrolling IS the scrub gesture — no pointer maths, no rubber-banding to
// reimplement — and the playhead never moves, which means playback re-renders
// nothing in this subtree. `ownerRef` arbitrates between the clock and the
// finger, because a programmatic scrollLeft fires exactly the event a swipe does.
//
// Every direct-manipulation gesture here captures the pointer on the element it
// started on. Without capture, a trim that wandered off the 150px-tall strip
// stopped receiving moves, never saw its pointerup, and left the timeline stuck
// in `touchAction: none` with a stale drag origin waiting for the next touch.

type Props = {
  project: StudioProject;
  sources: SourceMap;
  /** Individual stable handles rather than the PlaybackApi object: that object is
   *  rebuilt on every state change, which would defeat the memo below. */
  timeRef: React.RefObject<number>;
  subscribe: (fn: (time: number) => void) => () => void;
  seek: (time: number) => void;
  pause: () => void;
  selection: StudioSelection;
  onSelect: (selection: StudioSelection) => void;
  filmstrips: Record<string, FilmstripFrame[]>;
  waveforms: Record<string, number[]>;
  /** Beat positions in TIMELINE seconds, already mapped by the route. */
  beats: number[];
  onTrim: (clipId: string, edge: "in" | "out", sourceTime: number) => void;
  onReorder: (clipId: string, toIndex: number) => void;
  onCloseGap: (clipId: string) => void;
  onMoveAudio: (audioId: string, timelineStart: number, lane: number) => void;
  /** Move or trim a caption, sticker or pin: timeline seconds, and its lane. */
  onRetimeOverlay: (
    kind: "layer" | "pin",
    id: string,
    patch: { startTime?: number; endTime?: number; lane?: number },
  ) => void;
  onTrimAudio: (audioId: string, edge: "in" | "out", sourceTime: number) => void;
  onAddClips: () => void;
  /** The empty sound row's button: opens the Sound panel. */
  onAddSound: () => void;
  /** A panel is open: show only the ruler and the video row (the lanes
   *  underneath are still there, just out of the way). */
  short?: boolean;
  onToggleMasterMute: () => void;
  onOpenTransition: (clipId: string) => void;
  beginHistoryGroup: () => void;
  endHistoryGroup: () => void;
};

function StudioTimeline({
  project,
  sources,
  timeRef,
  subscribe,
  seek,
  pause,
  selection,
  onSelect,
  filmstrips,
  waveforms,
  beats,
  onTrim,
  onReorder,
  onCloseGap,
  onMoveAudio,
  onRetimeOverlay,
  onTrimAudio,
  onAddClips,
  onAddSound,
  short = false,
  onToggleMasterMute,
  onOpenTransition,
  beginHistoryGroup,
  endHistoryGroup,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pps, setPps] = useState(DEFAULT_PPS);
  const [halfWidth, setHalfWidth] = useState(0);
  const ownerRef = useRef<"engine" | "user">("engine");
  const idleTimer = useRef<number | null>(null);
  /** True while any direct-manipulation gesture owns the pointer, so scroll
   *  events it incidentally causes must not be read as scrubbing. */
  const gestureRef = useRef(false);

  const starts = useMemo(() => clipStarts(project.clips), [project.clips]);
  const extent = useMemo(() => timelineExtent(project), [project]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setHalfWidth(el.clientWidth / 2);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Clock -> scroll.
  useEffect(() => {
    return subscribe((t) => {
      const el = scrollRef.current;
      if (!el || ownerRef.current === "user") return;
      const target = t * pps;
      if (Math.abs(el.scrollLeft - target) > 0.5) el.scrollLeft = target;
    });
  }, [subscribe, pps]);

  // --- pinch zoom ----------------------------------------------------------
  const pinchRef = useRef<{ distance: number; pps: number; anchorTime: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  // Zooming holds the playhead's MOMENT still, not the scroll offset. This has
  // to bypass the ownership guard: a pinch is two pointerdowns, so ownership is
  // already "user" for its whole duration, and without the override the content
  // grew under a fixed scrollLeft and the playhead slid to a different second on
  // every zoom — the exact opposite of what "zoom in on this bit" means.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const pinch = pinchRef.current;
    if (pinch) {
      el.scrollLeft = pinch.anchorTime * pps;
      return;
    }
    if (ownerRef.current !== "user") el.scrollLeft = timeRef.current * pps;
  }, [pps, timeRef, halfWidth]);

  const armIdleRelease = useCallback(() => {
    if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
    // Ownership goes back to the clock only once the scroller has come to rest —
    // iOS momentum keeps firing events long after the finger is gone, and
    // handing back early makes the engine fight the fling.
    idleTimer.current = window.setTimeout(() => {
      ownerRef.current = "engine";
    }, 180);
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || ownerRef.current !== "user") return;
    // A pinch or a drag moves the content for its own reasons; reading that as a
    // scrub would drag the playhead along with it.
    if (pinchRef.current || gestureRef.current) return;
    seek(el.scrollLeft / pps);
    armIdleRelease();
  }, [armIdleRelease, seek, pps]);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      ownerRef.current = "user";
      if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
      pause();
      if (pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()];
        pinchRef.current = {
          distance: Math.hypot(b.x - a.x, b.y - a.y),
          pps,
          anchorTime: timeRef.current,
        };
      }
    },
    [pause, pps, timeRef],
  );

  const onPointerMoveZoom = useCallback((e: ReactPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pinch = pinchRef.current;
    if (!pinch || pointers.current.size < 2 || pinch.distance <= 0) return;
    const [a, b] = [...pointers.current.values()];
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    setPps(Math.min(MAX_PPS, Math.max(MIN_PPS, pinch.pps * (distance / pinch.distance))));
  }, []);

  const onPointerUpZoom = useCallback(
    (e: ReactPointerEvent) => {
      pointers.current.delete(e.pointerId);
      if (pointers.current.size < 2) pinchRef.current = null;
      if (pointers.current.size === 0) armIdleRelease();
    },
    [armIdleRelease],
  );

  // --- clip trim -----------------------------------------------------------
  const trimRef = useRef<{
    clipId: string;
    edge: "in" | "out";
    startX: number;
    startValue: number;
    speed: number;
  } | null>(null);
  // Clips sit end to end, so trimming a clip's FRONT moves its end in, not its
  // front: under the finger it looked like cutting from the back. While a front
  // trim is held, the clip (and everything after it) is drawn shifted by what
  // was cut, so the front edge follows the finger; it settles on release.
  const [frontTrim, setFrontTrim] = useState<{ clipId: string; startIn: number } | null>(null);

  const startTrim = useCallback(
    (clip: VideoClip, edge: "in" | "out") => (e: ReactPointerEvent) => {
      e.stopPropagation();
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      gestureRef.current = true;
      // The playhead follows the trimmed edge (see the effect below) without
      // the timeline scrolling under the finger.
      ownerRef.current = "user";
      if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
      pause();
      beginHistoryGroup();
      if (edge === "in") setFrontTrim({ clipId: clip.id, startIn: clip.inPoint });
      trimRef.current = {
        clipId: clip.id,
        edge,
        startX: e.clientX,
        startValue: edge === "in" ? clip.inPoint : clip.outPoint,
        speed: clip.speed,
      };
    },
    [beginHistoryGroup, pause],
  );

  // Show the frame being trimmed to: the first frame for a front trim, the
  // last for a back trim.
  useEffect(() => {
    const trim = trimRef.current;
    if (!trim) return;
    const i = project.clips.findIndex((c) => c.id === trim.clipId);
    if (i < 0) return;
    const at = trim.edge === "in" ? starts[i] : starts[i] + clipDuration(project.clips[i]) - 0.04;
    seek(Math.max(0, at));
  }, [project.clips, starts, seek]);

  const moveTrim = useCallback(
    (e: ReactPointerEvent) => {
      const trim = trimRef.current;
      if (!trim) return;
      e.stopPropagation();
      // Screen pixels are timeline seconds; a trim consumes SOURCE seconds, which
      // is timeline seconds times the clip's speed.
      const delta = ((e.clientX - trim.startX) / pps) * trim.speed;
      onTrim(trim.clipId, trim.edge, trim.startValue + delta);
    },
    [onTrim, pps],
  );

  const endTrim = useCallback(
    (e: ReactPointerEvent) => {
      if (!trimRef.current) return;
      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
      trimRef.current = null;
      gestureRef.current = false;
      setFrontTrim(null);
      // Settle with the playhead on the cut just made.
      ownerRef.current = "engine";
      const el = scrollRef.current;
      if (el) el.scrollLeft = timeRef.current * pps;
      endHistoryGroup();
    },
    [endHistoryGroup, pps, timeRef],
  );

  // --- clip select + long-press reorder ------------------------------------
  //
  // Holding a clip collapses the video track into equal squares and hides the
  // other tracks. At timeline scale a long clip is wider than the screen, so
  // moving one past another meant dragging further than a thumb can reach;
  // as squares the edit fits on screen and every swap is the same short step.
  // `startX` is the screen x of the held clip's square centre, and the clip
  // is drawn `lastX - startX` away from it, so it stays under the finger.
  //
  // Opening a gap by pulling a clip away belonged to the old full-scale drag
  // and doesn't survive the squares; gaps a project already has are kept on
  // the clips they belong to.
  const pressRef = useRef<{
    clipId: string;
    startX: number;
    startY: number;
    lastX: number;
    timer: number | null;
    active: boolean;
    moved: boolean;
    /** A swap has been asked for and not rendered yet. */
    swapPending: boolean;
    /** A mouse: dragging a clip reorders at once (see moveClipPress). */
    mouse: boolean;
    /** Starts the reorder: what the long-press timer runs. */
    arm: () => void;
  } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState(0);
  const compact = draggingId !== null;
  const clipsRef = useRef(project.clips);
  clipsRef.current = project.clips;
  /** Where the strip scrolls to as it turns into squares. */
  const enterLeft = useRef<number | null>(null);
  /** The clip just let go of, whose new start the playhead returns to. */
  const settleId = useRef<string | null>(null);

  useEffect(() => {
    if (pressRef.current) pressRef.current.swapPending = false;
  }, [project.clips]);

  const stepSquares = useCallback(() => {
    const press = pressRef.current;
    if (!press || !press.active) return;
    if (!press.swapPending) {
      const clips = clipsRef.current;
      const index = clips.findIndex((c) => c.id === press.clipId);
      const dx = press.lastX - press.startX;
      if (index >= 0 && dx > SQUARE / 2 && index < clips.length - 1) {
        press.swapPending = true;
        press.startX += SQUARE;
        onReorder(press.clipId, index + 1);
        navigator.vibrate?.(6);
      } else if (index > 0 && -dx > SQUARE / 2) {
        press.swapPending = true;
        press.startX -= SQUARE;
        onReorder(press.clipId, index - 1);
        navigator.vibrate?.(6);
      }
    }
    setDragOffset(press.lastX - press.startX);
  }, [onReorder]);

  const startClipPress = useCallback(
    (clip: VideoClip) => (e: ReactPointerEvent) => {
      const target = e.currentTarget as HTMLElement;
      const arm = () => {
        const press = pressRef.current;
        if (!press || press.moved || press.active) return;
        if (press.timer !== null) window.clearTimeout(press.timer);
        press.timer = null;
        press.active = true;
        // Capture only once the hold has actually armed a reorder. Capturing on
        // pointerdown would steal every scrub that merely began on a clip.
        target.setPointerCapture?.(e.pointerId);
        gestureRef.current = true;
        // Scroll so the held clip's square lands under the finger. Written by
        // the layout effect once the squares exist: a strip of short clips
        // can be narrower than its squares, and writing now would clamp.
        const el = scrollRef.current;
        const index = clipsRef.current.findIndex((c) => c.id === clip.id);
        if (el && index >= 0) {
          const rect = el.getBoundingClientRect();
          const centre = el.clientWidth / 2 + index * SQUARE + SQUARE / 2;
          const left = Math.min(
            clipsRef.current.length * SQUARE,
            Math.max(0, centre - (press.lastX - rect.left)),
          );
          enterLeft.current = left;
          press.startX = rect.left + centre - left;
          setDragOffset(press.lastX - press.startX);
        }
        setDraggingId(clip.id);
        beginHistoryGroup();
        navigator.vibrate?.(8);
      };
      const timer = window.setTimeout(arm, LONG_PRESS_MS);
      pressRef.current = {
        clipId: clip.id,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        timer,
        active: false,
        moved: false,
        swapPending: false,
        mouse: e.pointerType === "mouse",
        arm,
      };
    },
    [beginHistoryGroup],
  );

  const moveClipPress = useCallback(
    (e: ReactPointerEvent) => {
      const press = pressRef.current;
      if (!press) return;
      press.lastX = e.clientX;

      if (!press.active) {
        // Movement before the hold completes means the user is scrubbing, not
        // rearranging — disarm rather than hijack the scroll.
        if (
          Math.abs(e.clientX - press.startX) > TAP_SLOP ||
          Math.abs(e.clientY - press.startY) > TAP_SLOP
        ) {
          // A mouse can't scrub by dragging (the strip scrolls with the wheel
          // or trackpad), and people expect to click-and-drag a clip, not hold
          // still first -- so a drag that starts on a clip IS the reorder.
          if (press.mouse) {
            press.arm();
            if (press.active) stepSquares();
            return;
          }
          press.moved = true;
          if (press.timer !== null) window.clearTimeout(press.timer);
          press.timer = null;
        }
        return;
      }

      e.stopPropagation();

      stepSquares();
    },
    [stepSquares],
  );

  // Edge scroll while a clip is held, so a long edit can be reordered in one
  // gesture. Moving the strip moves the held clip's square on screen by the
  // same amount, so its origin follows and it stays under the finger while
  // its neighbours stream past.
  useEffect(() => {
    if (!draggingId) return;
    let frame = requestAnimationFrame(function tick() {
      const press = pressRef.current;
      const el = scrollRef.current;
      if (press?.active && el) {
        const r = el.getBoundingClientRect();
        const v =
          press.lastX < r.left + EDGE_ZONE
            ? -EDGE_SPEED
            : press.lastX > r.right - EDGE_ZONE
              ? EDGE_SPEED
              : 0;
        if (v !== 0) {
          const before = el.scrollLeft;
          el.scrollLeft = before + v;
          const moved = el.scrollLeft - before;
          if (moved !== 0) {
            press.startX -= moved;
            stepSquares();
          }
        }
      }
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [draggingId, stepSquares]);

  // Into squares: scroll the held clip under the finger. Out of squares: the
  // scroll position from square-land means nothing, so put the playhead on
  // the start of the clip that was moved.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (draggingId) {
      if (enterLeft.current !== null) el.scrollLeft = enterLeft.current;
      enterLeft.current = null;
      return;
    }
    const id = settleId.current;
    settleId.current = null;
    if (!id) return;
    const index = project.clips.findIndex((c) => c.id === id);
    if (index < 0) return;
    const t = starts[index];
    el.scrollLeft = t * pps;
    seek(t);
    // Only on entering and leaving a hold; the rest change for other reasons.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draggingId]);

  const endClipPress = useCallback(
    (e: ReactPointerEvent) => {
      const press = pressRef.current;
      if (!press) return;
      if (press.timer !== null) window.clearTimeout(press.timer);
      if (press.active) {
        (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
        gestureRef.current = false;
        settleId.current = press.clipId;
        endHistoryGroup();
      } else if (!press.moved) {
        // Selection happens on RELEASE. On pointerdown it meant that resting a
        // thumb on the track to scrub swapped the whole bottom toolbar out from
        // under it — the primary tools flickering away on every scrub.
        onSelect({ kind: "clip", id: press.clipId });
      }
      pressRef.current = null;
      setDraggingId(null);
      setDragOffset(0);
    },
    [endHistoryGroup, onSelect],
  );

  // --- chips: audio, captions, stickers, pins --------------------------------
  //
  // Select first, then drag. The first tap on a chip only selects it, and the
  // strip still scrolls under a finger that lands on an unselected one — with
  // a dozen chips stacked under the clips, grabbing whatever the thumb landed
  // on made every scrub move something by accident. Once a chip is selected,
  // dragging its body moves it in time and between lanes, and its white end
  // bars trim it. Edges snap to cuts, the playhead, beats and the other
  // chips' edges, with a guide line to say so.
  type ChipKind = "audio" | "layer" | "pin";
  const projectRef = useRef(project);
  projectRef.current = project;
  const beatsRef = useRef(beats);
  beatsRef.current = beats;
  const chipRef = useRef<{
    kind: ChipKind;
    id: string;
    mode: "move" | "in" | "out";
    startX: number;
    startY: number;
    /** The chip's timeline span and lane when the gesture began. */
    start: number;
    end: number;
    lane: number;
    laneH: number;
    /** Audio only: the source point under the chip's start, and its rate. */
    inPoint: number;
    speed: number;
    /** The rest of the chip's own track, for lane collisions. */
    others: { start: number; end: number; lane: number }[];
    targets: number[];
    moved: boolean;
  } | null>(null);
  const [snapLine, setSnapLine] = useState<number | null>(null);

  const startChip = useCallback(
    (kind: ChipKind, id: string, mode: "move" | "in" | "out") => (e: ReactPointerEvent) => {
      const p = projectRef.current;
      type Spanned = { id: string; start: number; end: number; lane: number };
      const audioSpans: Spanned[] = p.audio.map((a) => ({
        id: a.id,
        start: a.timelineStart,
        end: a.timelineStart + audioDuration(a),
        lane: a.lane ?? 0,
      }));
      const layerSpans = (text: boolean): Spanned[] =>
        p.layers
          .filter((l) => isTextLayer(l) === text)
          .map((l) => ({ id: l.id, start: l.startTime, end: l.endTime, lane: l.lane ?? 0 }));
      const pinSpans: Spanned[] = p.pins.map((pin) => ({
        id: pin.id,
        start: pin.startTime,
        end: pin.endTime,
        lane: pin.lane ?? 0,
      }));
      const layer = kind === "layer" ? p.layers.find((l) => l.id === id) : undefined;
      const track =
        kind === "audio"
          ? audioSpans
          : kind === "pin"
            ? pinSpans
            : layerSpans(layer ? isTextLayer(layer) : true);
      const self = track.find((s) => s.id === id);
      if (!self) return;
      const audio = kind === "audio" ? p.audio.find((a) => a.id === id) : undefined;

      e.stopPropagation();
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);

      const clipStartsAt = clipStarts(p.clips);
      const targets = [
        timeRef.current,
        0,
        ...p.clips.flatMap((c, i) => [clipStartsAt[i], clipStartsAt[i] + clipDuration(c)]),
        ...[...audioSpans, ...layerSpans(true), ...layerSpans(false), ...pinSpans]
          .filter((s) => s.id !== id)
          .flatMap((s) => [s.start, s.end]),
        ...beatsRef.current,
      ];
      chipRef.current = {
        kind,
        id,
        mode,
        startX: e.clientX,
        startY: e.clientY,
        start: self.start,
        end: self.end,
        lane: self.lane,
        laneH: kind === "audio" ? AUDIO_TRACK_H : LAYER_TRACK_H,
        inPoint: audio?.inPoint ?? 0,
        speed: audio?.speed ?? 1,
        others: track.filter((s) => s.id !== id),
        targets,
        moved: false,
      };
    },
    [timeRef],
  );

  const moveChip = useCallback(
    (e: ReactPointerEvent) => {
      const drag = chipRef.current;
      if (!drag) return;
      e.stopPropagation();
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved) {
        if (Math.abs(dx) <= TAP_SLOP && Math.abs(dy) <= TAP_SLOP) return;
        drag.moved = true;
        gestureRef.current = true;
        beginHistoryGroup();
      }

      const threshold = SNAP_PX / pps;
      const length = drag.end - drag.start;
      // Overlays live on the picture, so they stop where the video does;
      // audio may hang past the end (it's cut off there) — see projectDuration.
      const maxEnd =
        drag.kind === "audio" ? Infinity : Math.max(projectDuration(projectRef.current), drag.end);

      if (drag.mode === "move") {
        const raw = Math.min(Math.max(0, drag.start + dx / pps), maxEnd - length);
        const snapped = snapSpan(raw, length, drag.targets, threshold);
        const start = Math.min(Math.max(0, snapped.start), maxEnd - length);
        const wantLane = drag.lane + Math.round(dy / (drag.laneH + LANE_GAP));
        const lane = placeLane(drag.others, start, start + length, wantLane);
        setSnapLine(snapped.target);
        if (drag.kind === "audio") onMoveAudio(drag.id, start, lane);
        else
          onRetimeOverlay(drag.kind, drag.id, { startTime: start, endTime: start + length, lane });
        return;
      }

      const minLength = drag.kind === "audio" ? 0.1 : MIN_OVERLAY_SECONDS;
      if (drag.mode === "in") {
        const raw = Math.min(Math.max(0, drag.start + dx / pps), drag.end - minLength);
        const snapped = snapTime(raw, drag.targets, threshold);
        const start = Math.min(Math.max(0, snapped.time), drag.end - minLength);
        setSnapLine(snapped.target);
        if (drag.kind === "audio") {
          onTrimAudio(drag.id, "in", drag.inPoint + (start - drag.start) * drag.speed);
        } else {
          onRetimeOverlay(drag.kind, drag.id, { startTime: start });
        }
        return;
      }

      const raw = Math.max(drag.start + minLength, Math.min(maxEnd, drag.end + dx / pps));
      const snapped = snapTime(raw, drag.targets, threshold);
      const end = Math.max(drag.start + minLength, Math.min(maxEnd, snapped.time));
      setSnapLine(snapped.target);
      if (drag.kind === "audio") {
        onTrimAudio(drag.id, "out", drag.inPoint + (end - drag.start) * drag.speed);
      } else {
        onRetimeOverlay(drag.kind, drag.id, { endTime: end });
      }
    },
    [beginHistoryGroup, onMoveAudio, onRetimeOverlay, onTrimAudio, pps],
  );

  const endChip = useCallback(
    (e: ReactPointerEvent) => {
      const drag = chipRef.current;
      if (!drag) return;
      e.stopPropagation();
      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
      chipRef.current = null;
      setSnapLine(null);
      if (drag.moved) {
        gestureRef.current = false;
        endHistoryGroup();
      }
    },
    [endHistoryGroup],
  );

  /** Pointer handlers for a chip's body: live once it's selected, absent
   *  before, so an unselected chip is just part of the strip you scroll. */
  const chipBody = (kind: ChipKind, id: string, selected: boolean) =>
    selected
      ? {
          onPointerDown: startChip(kind, id, "move"),
          onPointerMove: moveChip,
          onPointerUp: endChip,
          onPointerCancel: endChip,
        }
      : {};

  // Stop the strip panning under a held clip. `touchAction` can't: a browser
  // latches it when the touch STARTS, so flipping it to "none" when the hold
  // fires 280ms in applies to the next touch, never this one — the pan won,
  // pointercancel fired, and the clip dropped the moment it moved. Nor can a
  // touchmove listener added at that point: Chrome and WebKit decide at
  // touchstart whether a sequence's touchmoves may be cancelled at all, and
  // with no blocking listener under the finger then, they can't. So the
  // listener is permanent and decides late, from the press itself.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const block = (e: TouchEvent) => {
      if ((pressRef.current?.active || chipRef.current?.moved) && e.cancelable) {
        e.preventDefault();
      }
    };
    el.addEventListener("touchmove", block, { passive: false });
    return () => el.removeEventListener("touchmove", block);
  }, []);

  // Tracks under the video row, each as many lanes deep as its overlaps need.
  const layout = useMemo(
    () =>
      timelineLayout({
        audio: laneCount(project.audio),
        text: laneCount(project.layers.filter(isTextLayer)),
        sticker: laneCount(project.layers.filter((l) => !isTextLayer(l))),
        pin: laneCount(project.pins),
      }),
    [project.audio, project.layers, project.pins],
  );
  const track = (kind: TrackKind) => layout.tracks.find((t) => t.kind === kind);
  const audioTrack = track("audio");
  const textTrack = track("text");
  const stickerTrack = track("sticker");
  const pinTrack = track("pin");

  const contentWidth = Math.max(extent * pps, 1);
  const lockScroll = draggingId !== null;
  const tickStep = useMemo(
    () =>
      RULER_STEPS.find((step) => step * pps >= MIN_TICK_PX) ?? RULER_STEPS[RULER_STEPS.length - 1],
    [pps],
  );
  const tickCount = Math.max(1, Math.ceil(extent / tickStep) + 1);

  return (
    // Grows with its lanes, up to a share of the screen; past that the lanes
    // scroll under a ruler and video row that stay put.
    <div
      className="relative w-full select-none"
      style={{
        height: short
          ? TIMELINE_SHORT_HEIGHT
          : `max(${TIMELINE_HEIGHT}px, min(${layout.height}px, 38svh))`,
      }}
    >
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMoveZoom}
        onPointerUp={onPointerUpZoom}
        onPointerCancel={onPointerUpZoom}
        // A long press is how a clip is picked up, and both browsers have
        // their own idea of what one means: Android opens an image menu, iOS a
        // Save/Share callout over the frames. Neither belongs on a timeline.
        onContextMenu={(e) => e.preventDefault()}
        className="absolute inset-0 overflow-auto [&::-webkit-scrollbar]:hidden"
        style={{
          WebkitTouchCallout: "none",
          WebkitUserSelect: "none",
          userSelect: "none",
          scrollbarWidth: "none",
          overscrollBehavior: "contain",
          touchAction: lockScroll ? "none" : "pan-x pan-y",
        }}
      >
        <div style={{ paddingLeft: halfWidth, paddingRight: halfWidth, width: "max-content" }}>
          <div
            className="relative"
            style={{
              width: compact ? project.clips.length * SQUARE : contentWidth,
              paddingBottom: 10,
            }}
          >
            {/* Beat lines down the lanes. The ruler and video row draw their
                own, inside the sticky header that covers these. */}
            {(compact ? [] : beats).map((t, i) => (
              <div
                key={i}
                className="absolute bottom-0 w-px pointer-events-none"
                style={{
                  left: t * pps,
                  top: TRACK_TOP_PAD + RULER_H + VIDEO_TRACK_H,
                  background: "rgba(255,255,255,0.16)",
                }}
              />
            ))}

            {/* Ruler and video row: sticky, so when the lanes outgrow the
                timeline and scroll, the clips stay in view — and the pinned
                mute and + buttons stay level with them. */}
            <div
              className="sticky top-0"
              style={{ zIndex: 4, background: "#000", paddingTop: TRACK_TOP_PAD }}
            >
              {/* ---------------- ruler ---------------- */}
              {/* Without a scale, a 23x zoom range leaves you with no idea where
                you are — and this editor asks you to land cuts on a beat. */}
              <div className="relative" style={{ height: RULER_H }}>
                {Array.from({ length: compact ? 0 : tickCount }, (_, i) => {
                  const t = i * tickStep;
                  return (
                    <div
                      key={i}
                      className="absolute top-0 flex items-start gap-1"
                      style={{ left: t * pps }}
                    >
                      <span style={{ width: 1, height: 5, background: "rgba(255,255,255,0.28)" }} />
                      <span
                        className="text-[10px] font-medium leading-none"
                        style={{ color: "rgba(255,255,255,0.6)" }}
                      >
                        {formatTimecode(t, tickStep < 1)}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Beat markers sit under everything, so they read as a grid rather
                than as another object competing with the clips. */}
              {(compact ? [] : beats).map((t, i) => (
                <div
                  key={i}
                  className="absolute bottom-0 w-px pointer-events-none"
                  style={{ left: t * pps, top: RULER_H, background: "rgba(255,255,255,0.16)" }}
                />
              ))}

              {/* ---------------- video track ---------------- */}
              <div className="relative" style={{ height: VIDEO_TRACK_H }}>
                {/* Empty space between clips. Black in the finished video, so
                  drawn as a dark hole rather than left see-through. */}
                {project.clips.map((clip, index) => {
                  const gap = clip.gapBefore ?? 0;
                  if (gap <= 0 || compact) return null;
                  const width = gap * pps - CLIP_GAP;
                  if (width <= 0) return null;
                  return (
                    <div
                      key={`gap-${clip.id}`}
                      className="absolute top-0 flex items-center justify-center"
                      style={{
                        left: (starts[index] - gap) * pps + CLIP_GAP / 2,
                        width,
                        height: VIDEO_TRACK_H,
                        borderRadius: 6,
                        background: "#050505",
                        border: "1px dashed rgba(255,255,255,0.16)",
                        zIndex: 0,
                      }}
                    >
                      {width > 30 && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => onCloseGap(clip.id)}
                          aria-label="Close gap"
                          className="oak-hit flex h-7 w-7 items-center justify-center rounded-full active:scale-90"
                          style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}

                {project.clips.map((clip, index) => {
                  const source = sources[clip.sourceId];
                  const duration = clipDuration(clip);
                  // Inset by half the gap on each side — see CLIP_GAP. Only the
                  // drawing moves; starts[] and the cut buttons stay on the
                  // true timeline positions.
                  const width = compact
                    ? SQUARE - CLIP_GAP
                    : Math.max(6, duration * pps - CLIP_GAP);
                  const isSelected =
                    !compact && selection?.kind === "clip" && selection.id === clip.id;
                  const isDragging = draggingId === clip.id;
                  const trimIndex = frontTrim
                    ? project.clips.findIndex((c) => c.id === frontTrim.clipId)
                    : -1;
                  const trimShift =
                    trimIndex >= 0 && index >= trimIndex
                      ? ((project.clips[trimIndex].inPoint - frontTrim!.startIn) /
                          project.clips[trimIndex].speed) *
                        pps
                      : 0;
                  return (
                    <div
                      key={clip.id}
                      onPointerDown={startClipPress(clip)}
                      onPointerMove={moveClipPress}
                      onPointerUp={endClipPress}
                      onPointerCancel={endClipPress}
                      className="absolute top-0 overflow-hidden"
                      style={{
                        left:
                          (compact ? index * SQUARE : starts[index] * pps) +
                          CLIP_GAP / 2 +
                          trimShift,
                        width,
                        height: VIDEO_TRACK_H,
                        borderRadius: 6,
                        transform: isDragging
                          ? `translateX(${dragOffset}px) scale(1.08)`
                          : undefined,
                        zIndex: isDragging ? 5 : isSelected ? 3 : 1,
                        boxShadow: isDragging ? "0 8px 22px rgba(0,0,0,0.55)" : undefined,
                        outline: isSelected ? "2px solid #fff" : "1px solid rgba(255,255,255,0.10)",
                        outlineOffset: -1,
                        background: "#151515",
                      }}
                    >
                      <ClipTiles
                        frames={source ? filmstrips[source.id] : undefined}
                        fallbackUrl={source?.kind === "image" ? source.url : undefined}
                        inPoint={clip.inPoint}
                        outPoint={clip.outPoint}
                        width={width}
                      />

                      {/* Live length of the selected clip, so a trim can be
                        judged in seconds rather than by eye. */}
                      {isSelected && width > 40 && (
                        <span
                          className="pointer-events-none absolute top-0.5 rounded px-1 text-[11px] font-semibold leading-[15px] tabular-nums"
                          style={{
                            left: HANDLE_W + 2,
                            background: "rgba(0,0,0,0.68)",
                            color: "#fff",
                            zIndex: 5,
                          }}
                        >
                          {duration < 10 ? duration.toFixed(1) : Math.round(duration)}s
                        </span>
                      )}

                      <div
                        className="absolute inset-x-0 bottom-0 flex items-center gap-1 px-1 pb-0.5"
                        hidden={compact}
                      >
                        {(clip.muted || project.masterMuted) && (
                          <Badge>
                            <VolumeX size={10} aria-label="Muted" />
                          </Badge>
                        )}
                        {/* The same glyph as Detach audio in the toolbar. It used to
                          say "split", the name of a different tool. */}
                        {clip.audioDetached && (
                          <Badge>
                            <Unlink size={10} aria-label="Audio detached" />
                          </Badge>
                        )}
                        {clip.speed !== 1 && <Badge>{clip.speed}x</Badge>}
                      </div>

                      {isSelected && (
                        <>
                          <TrimHandle
                            side="left"
                            onPointerDown={startTrim(clip, "in")}
                            onPointerMove={moveTrim}
                            onPointerUp={endTrim}
                          />
                          <TrimHandle
                            side="right"
                            onPointerDown={startTrim(clip, "out")}
                            onPointerMove={moveTrim}
                            onPointerUp={endTrim}
                          />
                        </>
                      )}
                    </div>
                  );
                })}

                {/* Transition buttons live ON the cut — the cut is the thing being
                  changed, not either clip. */}
                {project.clips.slice(1).map((clip, i) =>
                  compact ||
                  (clip.gapBefore ?? 0) > 0 ||
                  // Steps aside while either neighbour is selected: that is
                  // when the trim handles need these same pixels, and a 44px
                  // target sitting on the cut would swallow both of them. The
                  // clip toolbar's Transition button covers the selected clip.
                  (selection?.kind === "clip" &&
                    (selection.id === clip.id || selection.id === project.clips[i].id)) ? null : (
                    <button
                      key={`cut-${clip.id}`}
                      onClick={() => onOpenTransition(clip.id)}
                      aria-label="Change transition"
                      className="oak-hit absolute flex items-center justify-center rounded-[4px]"
                      style={{
                        left: starts[i + 1] * pps - 9,
                        top: VIDEO_TRACK_H / 2 - 9,
                        width: 18,
                        height: 18,
                        zIndex: 6,
                        background: clip.transitionIn.kind === "none" ? "rgba(0,0,0,0.72)" : "#fff",
                        color: clip.transitionIn.kind === "none" ? "#fff" : "#000",
                        border: "1px solid rgba(255,255,255,0.5)",
                      }}
                    >
                      <Sparkles size={10} />
                    </button>
                  ),
                )}
              </div>
            </div>

            {/* ---------------- audio track ---------------- */}
            <div
              className="relative"
              style={{ height: audioTrack?.height ?? AUDIO_TRACK_H, marginTop: TRACK_GAP }}
            >
              {(compact ? [] : project.audio).map((audio) => {
                const source = sources[audio.sourceId];
                const width = Math.max(24, audioDuration(audio) * pps);
                const isSelected = selection?.kind === "audio" && selection.id === audio.id;
                return (
                  <div
                    key={audio.id}
                    {...chipBody("audio", audio.id, isSelected)}
                    onClick={() => {
                      if (!isSelected) onSelect({ kind: "audio", id: audio.id });
                    }}
                    className="absolute flex items-center gap-1 overflow-hidden px-1.5"
                    style={{
                      top: laneTop(audio.lane ?? 0, AUDIO_TRACK_H),
                      left: audio.timelineStart * pps,
                      width,
                      height: AUDIO_TRACK_H,
                      borderRadius: 6,
                      background: audio.muted ? "rgba(99,102,241,0.35)" : "#6366F1",
                      outline: isSelected ? "2px solid #fff" : "none",
                      outlineOffset: -1,
                      // Latched at touchstart, which is fine here: a chip is
                      // selected by an earlier tap, so by the time a finger
                      // lands to drag it this is already "none".
                      touchAction: isSelected ? "none" : "pan-x pan-y",
                    }}
                  >
                    <Music2 size={11} className="shrink-0 text-white" />
                    <span className="text-[11px] font-medium text-white truncate">
                      {audio.label}
                    </span>
                    <Waveform
                      peaks={peaksForRange(
                        source ? waveforms[source.id] : undefined,
                        source?.duration ?? 0,
                        audio.inPoint,
                        audio.outPoint,
                        Math.max(4, Math.floor(width / 3)),
                      )}
                    />
                    {isSelected && (
                      <>
                        <TrimHandle
                          side="left"
                          compact
                          onPointerDown={startChip("audio", audio.id, "in")}
                          onPointerMove={moveChip}
                          onPointerUp={endChip}
                        />
                        <TrimHandle
                          side="right"
                          compact
                          onPointerDown={startChip("audio", audio.id, "out")}
                          onPointerMove={moveChip}
                          onPointerUp={endChip}
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {snapLine !== null && (
              <div
                aria-hidden
                className="pointer-events-none absolute top-0 bottom-0"
                style={{ left: snapLine * pps, width: 1, background: "#FACC15", zIndex: 6 }}
              />
            )}

            {/* ---------------- overlay tracks ---------------- */}
            {/* Text, then stickers and drawings, then product pins — each its
                own track, so a caption and a sticker on screen together are
                two chips you can both reach. */}
            <OverlayTrack height={textTrack?.height ?? LAYER_TRACK_H}>
              {(compact ? [] : project.layers.filter(isTextLayer)).map((layer) => (
                <OverlayChip
                  key={layer.id}
                  icon={<TypeIcon size={11} className="shrink-0" />}
                  label={layer.kind === "text" ? layer.content || "Text" : "Text"}
                  start={layer.startTime}
                  end={layer.endTime}
                  lane={layer.lane ?? 0}
                  pps={pps}
                  selected={selection?.kind === "layer" && selection.id === layer.id}
                  onSelect={() => onSelect({ kind: "layer", id: layer.id })}
                  body={chipBody(
                    "layer",
                    layer.id,
                    selection?.kind === "layer" && selection.id === layer.id,
                  )}
                  onTrimStart={startChip("layer", layer.id, "in")}
                  onTrimEnd={startChip("layer", layer.id, "out")}
                  onTrimMove={moveChip}
                  onTrimUp={endChip}
                />
              ))}
            </OverlayTrack>
            {stickerTrack && (
              <OverlayTrack height={stickerTrack.height}>
                {(compact ? [] : project.layers.filter((l) => !isTextLayer(l))).map((layer) => (
                  <OverlayChip
                    key={layer.id}
                    icon={
                      layer.kind === "draw" ? (
                        <PenLine size={11} className="shrink-0" />
                      ) : (
                        <StickerIcon size={11} className="shrink-0" />
                      )
                    }
                    label={layer.kind === "draw" ? "Drawing" : "Sticker"}
                    start={layer.startTime}
                    end={layer.endTime}
                    lane={layer.lane ?? 0}
                    pps={pps}
                    selected={selection?.kind === "layer" && selection.id === layer.id}
                    onSelect={() => onSelect({ kind: "layer", id: layer.id })}
                    body={chipBody(
                      "layer",
                      layer.id,
                      selection?.kind === "layer" && selection.id === layer.id,
                    )}
                    onTrimStart={startChip("layer", layer.id, "in")}
                    onTrimEnd={startChip("layer", layer.id, "out")}
                    onTrimMove={moveChip}
                    onTrimUp={endChip}
                  />
                ))}
              </OverlayTrack>
            )}
            {pinTrack && (
              <OverlayTrack height={pinTrack.height}>
                {(compact ? [] : project.pins).map((pin) => (
                  <OverlayChip
                    key={pin.id}
                    icon={<Tag size={11} className="shrink-0" />}
                    label={pin.title || "Product"}
                    start={pin.startTime}
                    end={pin.endTime}
                    lane={pin.lane ?? 0}
                    pps={pps}
                    selected={selection?.kind === "pin" && selection.id === pin.id}
                    onSelect={() => onSelect({ kind: "pin", id: pin.id })}
                    body={chipBody(
                      "pin",
                      pin.id,
                      selection?.kind === "pin" && selection.id === pin.id,
                    )}
                    onTrimStart={startChip("pin", pin.id, "in")}
                    onTrimEnd={startChip("pin", pin.id, "out")}
                    onTrimMove={moveChip}
                    onTrimUp={endChip}
                  />
                ))}
              </OverlayTrack>
            )}
          </div>
        </div>
      </div>

      {/* Fixed playhead. Never moves, never re-renders. */}
      <div
        className="absolute top-0 bottom-0 pointer-events-none"
        style={{ left: "50%", width: 2, marginLeft: -1, background: "#fff", zIndex: 8 }}
      />

      {/* Pinned to the SCREEN, not the scrolling content — exactly as the
          reference shows, and so the empty-track hint below doesn't slide out of
          sight the moment you scrub. */}
      <button
        onClick={onToggleMasterMute}
        aria-label={project.masterMuted ? "Unmute timeline" : "Mute timeline"}
        aria-pressed={project.masterMuted}
        className="oak-hit absolute flex items-center justify-center rounded-full"
        style={{
          left: 10,
          top: VIDEO_TRACK_CENTER - 16,
          width: 32,
          height: 32,
          background: "rgba(0,0,0,0.6)",
          zIndex: 9,
        }}
      >
        {project.masterMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
      </button>

      <button
        onClick={onAddClips}
        aria-label="Add clips from gallery"
        className="oak-hit absolute flex items-center justify-center rounded-lg transition-transform active:scale-95"
        style={{
          right: 10,
          top: VIDEO_TRACK_CENTER - 16,
          width: 32,
          height: 32,
          background: "#fff",
          color: "#000",
          zIndex: 9,
        }}
      >
        <Plus size={19} />
      </button>

      {/* The empty sound row offers what goes in it. It used to carry a
          sentence ("Detach a clip's audio, or add a track…") centred across
          the screen, which put the playhead line through the middle of it;
          this starts just right of the playhead, where a sound added now
          would land. Not while a panel has the timeline cut down to its clips:
          it sits outside the scroller, so it would hang over the panel. */}
      {project.audio.length === 0 && !short && (
        <button
          type="button"
          onClick={onAddSound}
          className="oak-hit oak-motion-control absolute flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold active:scale-95"
          style={{
            left: "calc(50% + 10px)",
            top: TRACK_TOP_PAD + RULER_H + VIDEO_TRACK_H + TRACK_GAP + (AUDIO_TRACK_H - 30) / 2,
            height: 30,
            background: "rgba(255,255,255,0.12)",
            color: "#fff",
            zIndex: 7,
          }}
        >
          <Plus size={15} /> Add sound
        </button>
      )}
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="inline-flex items-center gap-0.5 rounded px-1 text-[11px] font-semibold leading-[15px]"
      style={{ background: "rgba(0,0,0,0.68)", color: "#fff" }}
    >
      {children}
    </span>
  );
}

function TrimHandle({
  side,
  compact,
  dark,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  side: "left" | "right";
  compact?: boolean;
  /** For a chip that is itself white when selected. */
  dark?: boolean;
  onPointerDown: (e: ReactPointerEvent) => void;
  onPointerMove: (e: ReactPointerEvent) => void;
  onPointerUp: (e: ReactPointerEvent) => void;
}) {
  return (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className="absolute top-0 bottom-0 flex items-center justify-center"
      style={{
        [side]: 0,
        width: compact ? HANDLE_W - 3 : HANDLE_W,
        background: dark ? "#111" : "#fff",
        borderRadius: side === "left" ? "6px 0 0 6px" : "0 6px 6px 0",
        cursor: "ew-resize",
        touchAction: "none",
        zIndex: 4,
      }}
    >
      <span
        style={{
          width: 2,
          height: 14,
          borderRadius: 1,
          background: dark ? "rgba(255,255,255,0.7)" : "rgba(0,0,0,0.55)",
        }}
      />
      {/* The grab area reaches inward past the drawn 14px bar — into the clip,
          never outward over its neighbour, and never outside the clip's own
          overflow clip, which would cut it off anyway. */}
      <span
        aria-hidden
        className="absolute inset-y-0"
        style={{ [side]: 0, width: compact ? 24 : 30 }}
      />
    </div>
  );
}

const ClipTiles = memo(function ClipTiles({
  frames,
  fallbackUrl,
  inPoint,
  outPoint,
  width,
}: {
  frames: FilmstripFrame[] | undefined;
  fallbackUrl: string | undefined;
  inPoint: number;
  outPoint: number;
  width: number;
}) {
  // Tiles get wider rather than more numerous past the cap — see MAX_TILES_PER_CLIP.
  const tileW = Math.max(TILE_W, width / MAX_TILES_PER_CLIP);
  const count = Math.max(1, Math.ceil(width / tileW));
  const tiles = frames ? tilesForRange(frames, inPoint, outPoint, count) : [];
  if (tiles.length === 0) {
    return fallbackUrl ? (
      <div
        className="absolute inset-0"
        style={{ backgroundImage: `url(${fallbackUrl})`, backgroundSize: "cover" }}
      />
    ) : null;
  }
  return (
    <div className="absolute inset-0 flex">
      {tiles.map((url, i) => (
        <div
          key={i}
          className="h-full shrink-0"
          style={{ width: tileW, backgroundImage: `url(${url})`, backgroundSize: "cover" }}
        />
      ))}
    </div>
  );
});

function Waveform({ peaks }: { peaks: number[] }) {
  if (peaks.length === 0) return null;
  return (
    <div className="flex h-full flex-1 items-center gap-px overflow-hidden opacity-70">
      {peaks.map((p, i) => (
        <span
          key={i}
          style={{
            width: 2,
            height: `${Math.max(8, p * 78)}%`,
            background: "#fff",
            borderRadius: 1,
            flexShrink: 0,
          }}
        />
      ))}
    </div>
  );
}

function OverlayTrack({ height, children }: { height: number; children: React.ReactNode }) {
  return (
    <div className="relative" style={{ height, marginTop: TRACK_GAP }}>
      {children}
    </div>
  );
}

type PointerHandler = (e: ReactPointerEvent) => void;

/** A caption, sticker, drawing or pin on its track: where it starts, how
 *  long it stays, and which lane it sits in. Selected, its body drags and its
 *  ends trim — see "chips" in the timeline. */
function OverlayChip({
  icon,
  label,
  start,
  end,
  lane,
  pps,
  selected,
  onSelect,
  body,
  onTrimStart,
  onTrimEnd,
  onTrimMove,
  onTrimUp,
}: {
  icon: React.ReactNode;
  label: string;
  start: number;
  end: number;
  lane: number;
  pps: number;
  selected: boolean;
  onSelect: () => void;
  body: Partial<
    Record<"onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel", PointerHandler>
  >;
  onTrimStart: PointerHandler;
  onTrimEnd: PointerHandler;
  onTrimMove: PointerHandler;
  onTrimUp: PointerHandler;
}) {
  const width = Math.max(28, (end - start) * pps);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={label}
      {...body}
      onClick={() => {
        if (!selected) onSelect();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onSelect();
      }}
      className="absolute flex items-center gap-1 overflow-hidden"
      style={{
        top: laneTop(lane, LAYER_TRACK_H),
        left: start * pps,
        width,
        height: LAYER_TRACK_H,
        borderRadius: 5,
        // Room for the trim bars when selected, so they don't sit on the label.
        paddingLeft: selected ? HANDLE_W : 6,
        paddingRight: selected ? HANDLE_W : 6,
        background: selected ? "#fff" : "rgba(255,255,255,0.16)",
        color: selected ? "#000" : "#fff",
        zIndex: selected ? 3 : 1,
        touchAction: selected ? "none" : "pan-x pan-y",
      }}
    >
      {icon}
      <span className="truncate text-[11px] font-medium">{label}</span>
      {selected && (
        <>
          <TrimHandle
            side="left"
            compact
            dark
            onPointerDown={onTrimStart}
            onPointerMove={onTrimMove}
            onPointerUp={onTrimUp}
          />
          <TrimHandle
            side="right"
            compact
            dark
            onPointerDown={onTrimEnd}
            onPointerMove={onTrimMove}
            onPointerUp={onTrimUp}
          />
        </>
      )}
    </div>
  );
}

/** Memoised on purpose: playback moves the tracks by writing scrollLeft, so this
 *  subtree only re-renders when the edit itself changes. */
export default memo(StudioTimeline);

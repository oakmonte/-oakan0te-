import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Pause, Play, Search } from "lucide-react";
import CameraPanel from "@/components/camera/CameraPanel";
import { ChipRow, Pill } from "@/components/studio/controls";
import { authedFetch } from "@/lib/authed-fetch";
import {
  type LibraryTrack,
  type SoundKind,
  SOUND_EFFECT_TAGS,
  SOUND_GENRES,
  formatDuration,
} from "@/lib/sound-library";

// Pick a track from the catalogue.
//
// Shared by the photo editor and the after-shot editor so a sound is chosen
// the same way whichever screen the seller arrived from.
//
// It hands back a `LibraryTrack` rather than a ready-made sound. The caller
// owns the shape it keeps (`PhotoSound` on one screen, `CaptureAudio` on the
// other) and this component has no business knowing about either.
//
// This catalogue is the ONLY way to put a sound on a post. There used to be a
// "use a sound from your phone" row here as well, and it was removed on
// purpose — see the note in POSTPONED 0.2. The short version: Oakmonte stores
// the file on its own CDN and serves it publicly under a post selling
// something, so an uploaded track is Oakmonte distributing it commercially,
// and we hold no licences for that. Every track reachable from this sheet is
// one we can prove we were allowed to use.

const SEARCH_DEBOUNCE_MS = 350;

type Props = {
  open: boolean;
  onClose: () => void;
  onPick: (track: LibraryTrack, kind: SoundKind) => void;
  /** Offer a Music / Effects switch. Only an editor that mixes several
   *  sounds into the video has a use for effects; everywhere else a post has
   *  one sound, and it is a song. */
  withEffects?: boolean;
  /** Which tab to open on, when `withEffects`. */
  initialKind?: SoundKind;
};

export default function SoundLibrarySheet({
  open,
  onClose,
  onPick,
  withEffects = false,
  initialKind = "music",
}: Props) {
  const [kind, setKind] = useState<SoundKind>(withEffects ? initialKind : "music");
  // Each tab remembers its own chip, so flipping to Effects and back doesn't
  // lose the genre you were browsing.
  const [genres, setGenres] = useState<Record<SoundKind, string>>({
    music: SOUND_GENRES[0].id,
    sfx: SOUND_EFFECT_TAGS[0].id,
  });
  const genre = genres[kind];
  const setGenre = (id: string) => setGenres((prev) => ({ ...prev, [kind]: id }));
  const chips = kind === "sfx" ? SOUND_EFFECT_TAGS : SOUND_GENRES;

  useEffect(() => {
    if (open && withEffects) setKind(initialKind);
  }, [open, withEffects, initialKind]);
  const [text, setText] = useState("");
  const [tracks, setTracks] = useState<LibraryTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement>(null);

  // Every search supersedes the one before it. Without this a fast typist gets
  // whichever response happens to land last rather than the one matching what
  // is on screen — the classic search-box race, and on screen it just looks
  // like the filter is broken.
  const requestRef = useRef(0);

  const load = useCallback(async (nextGenre: string, nextText: string, nextKind: SoundKind) => {
    const id = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ genre: nextGenre });
      if (nextText.trim()) params.set("q", nextText.trim());
      if (nextKind === "sfx") params.set("kind", "sfx");
      const res = await authedFetch(`/api/sounds?${params.toString()}`);
      const body = await res.json();
      if (id !== requestRef.current) return;
      // Signed out is not a connection problem, and telling someone to check
      // their signal when they need to sign in sends them the wrong way.
      if (res.status === 401) {
        setError("Sign in to use the sound library.");
        setTracks([]);
        return;
      }
      if (!res.ok) throw new Error(body?.error ?? "Couldn't load sounds");
      setTracks(body.tracks ?? []);
    } catch (err) {
      if (id !== requestRef.current) return;
      console.error("SoundLibrarySheet: load failed", err);
      setError("Couldn't load sounds. Check your connection and try again.");
      setTracks([]);
    } finally {
      if (id === requestRef.current) setLoading(false);
    }
  }, []);

  // A genre tap applies at once; typing waits, so we aren't firing a search
  // per keystroke at somebody else's free service.
  useEffect(() => {
    if (!open) return;
    if (!text.trim()) {
      void load(genre, "", kind);
      return;
    }
    const timer = setTimeout(() => void load(genre, text, kind), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [open, genre, text, kind, load]);

  // Nothing should still be playing behind a closed sheet.
  useEffect(() => {
    if (open) return;
    audioRef.current?.pause();
    setPlayingId(null);
  }, [open]);

  function togglePreview(track: LibraryTrack) {
    const el = audioRef.current;
    if (!el) return;
    if (playingId === track.id) {
      el.pause();
      setPlayingId(null);
      return;
    }
    el.src = track.streamUrl;
    // This runs inside a tap, so autoplay policy is already satisfied. A
    // rejection here is a real failure — a transcode that never got made, or
    // no network — and saying so beats a button that silently does nothing.
    void el.play().then(
      () => setPlayingId(track.id),
      () => {
        setPlayingId(null);
        setError("That track wouldn't play. Try another one.");
      },
    );
  }

  function choose(track: LibraryTrack) {
    audioRef.current?.pause();
    setPlayingId(null);
    onPick(track, kind);
    onClose();
  }

  return (
    <CameraPanel
      open={open}
      title="Sound"
      onClose={onClose}
      height={600}
      // Search and genres are pinned: the results scroll UNDER them rather
      // than dragging the controls up into the sheet's header with them.
      toolbar={
        <>
          {withEffects && (
            <div className="mb-3 flex rounded-full bg-white/[0.08] p-1" role="tablist">
              {(
                [
                  ["music", "Music"],
                  ["sfx", "Effects"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={kind === id}
                  onClick={() => setKind(id)}
                  className={`oak-motion-control h-11 flex-1 rounded-full text-[15px] font-semibold active:scale-[0.98] ${
                    kind === id ? "bg-white text-black" : "text-white/85"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="relative mb-3">
            <Search
              size={18}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-white/70"
            />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={kind === "sfx" ? "Search for an effect" : "Search for a sound"}
              aria-label={kind === "sfx" ? "Search for an effect" : "Search for a sound"}
              enterKeyHint="search"
              // 16px: anything smaller and iOS zooms the page in on focus.
              className="h-12 w-full rounded-xl bg-white/[0.10] pl-11 pr-3.5 text-[16px] text-white outline-none placeholder:text-white/60 focus:bg-white/[0.14]"
            />
          </div>

          {/* Genres rather than only a search box. Nobody knows what to type into
              a catalogue they have never seen, and the honest answer to "what is
              in here" is a row of things to tap. */}
          <ChipRow className="no-scrollbar">
            {chips.map((g) => (
              <Pill key={g.id} active={genre === g.id} onClick={() => setGenre(g.id)}>
                {g.label}
              </Pill>
            ))}
          </ChipRow>
        </>
      }
    >
      {error && <p className="px-1 pb-2 pt-1 text-[15px] leading-snug text-[#FF8A8A]">{error}</p>}

      {loading && tracks.length === 0 ? (
        <div className="flex justify-center py-10">
          <Loader2 size={26} className="animate-spin text-white/70" />
        </div>
      ) : tracks.length === 0 ? (
        <p className="px-2 py-10 text-center text-[15px] leading-snug text-white/80">
          {text.trim() ? `Nothing here for "${text.trim()}".` : "No sounds in this one yet."}
        </p>
      ) : (
        <ul className="pb-4">
          {tracks.map((track) => {
            const playing = playingId === track.id;
            return (
              <li key={track.id} className="flex items-center gap-3 py-2.5">
                <button
                  type="button"
                  onClick={() => togglePreview(track)}
                  aria-label={playing ? `Pause ${track.title}` : `Play ${track.title}`}
                  className="oak-motion-control flex h-12 w-12 shrink-0 items-center justify-center rounded-full active:scale-90"
                  style={{ background: playing ? "#fff" : "rgba(255,255,255,0.12)" }}
                >
                  {playing ? (
                    <Pause size={19} fill="black" strokeWidth={0} />
                  ) : (
                    <Play size={19} className="ml-[3px]" fill="white" strokeWidth={0} />
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold leading-snug text-white">
                    {track.title}
                  </p>
                  {/* Artist and licence are shown before the track is picked,
                      not after. For a CC BY track the credit is a condition of
                      using it at all, so a seller is entitled to see whose name
                      is about to go under their post. */}
                  <p className="truncate pt-0.5 text-[14px] leading-snug text-white/70">
                    {[track.artist, formatDuration(track.durationSeconds), track.licence.name]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => choose(track)}
                  aria-label={`Use ${track.title}`}
                  className="oak-motion-control flex h-11 shrink-0 items-center rounded-full bg-white px-5 text-[15px] font-semibold text-black active:scale-95"
                >
                  Use
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <audio ref={audioRef} onEnded={() => setPlayingId(null)} className="hidden" />
    </CameraPanel>
  );
}

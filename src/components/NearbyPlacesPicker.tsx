import { useRef, useState } from "react";
import { Check, ChevronDown, Loader2, MapPin } from "lucide-react";
import type { PickedAddress } from "@/components/AddressAutocomplete";
import type { NearbyPlace } from "@/lib/current-location";
import { fetchAddress, newToken } from "@/lib/places-client";

/** After "use my current location": the named places around the pin, so the
 *  person says where they are instead of the app guessing (the campus or the
 *  hall inside it). Tapping one looks it up the way a typed suggestion does,
 *  postal code included, and hands the address to onPick.
 *
 *  Folded to one row until tapped (Diadem, 2026-12-08): the location already
 *  filled the address in, and seven rows pushed the rest of the form off the
 *  screen for what is only a correction. */
export function NearbyPlacesPicker({
  places,
  onPick,
  tone = "dark",
}: {
  places: NearbyPlace[];
  onPick: (address: PickedAddress, place: NearbyPlace) => void;
  tone?: "dark" | "dashboard";
}) {
  const [loading, setLoading] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // Once a place is picked the list folds away to just that place, with a
  // way to open it again -- seven rows left hanging under a filled-in
  // address read as "you still have to choose".
  const [open, setOpen] = useState(false);
  const token = useRef(newToken());
  if (places.length === 0) return null;

  const box = tone === "dark" ? "border-white/35" : "border-sd-line";
  const muted = tone === "dark" ? "text-white/50" : "text-sd-ink-muted";
  const row = tone === "dark" ? "active:bg-white/10" : "active:bg-sd-elevated";
  const divider = tone === "dark" ? "divide-white/30" : "divide-sd-line";

  async function choose(p: NearbyPlace) {
    if (loading) return;
    setLoading(p.placeId);
    const address = await fetchAddress(p.placeId, token.current).catch(() => null);
    token.current = newToken();
    setLoading(null);
    if (!address) return;
    setPicked(p.placeId);
    setOpen(false);
    onPick(address, p);
  }

  const chosen = places.find((p) => p.placeId === picked);
  if (chosen && !open) {
    return (
      <div className={`flex items-center gap-3 rounded-xl border ${box} px-3.5 py-3`}>
        <Check size={16} className="shrink-0" />
        <span className="flex-1 min-w-0">
          <span className="block text-sm truncate">{chosen.name}</span>
          {chosen.secondary && (
            <span className={`block text-xs truncate ${muted}`}>{chosen.secondary}</span>
          )}
        </span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="shrink-0 text-[13px] font-semibold underline underline-offset-2"
        >
          Change
        </button>
      </div>
    );
  }

  return (
    <div className={`rounded-xl border ${box} overflow-hidden`}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`w-full min-h-[58px] flex items-center gap-3 px-4 py-4 text-left ${row}`}
      >
        <MapPin size={16} className={`shrink-0 ${muted}`} />
        <span className="flex-1 min-w-0 text-sm">Not quite right? Pick where you are</span>
        <span className={`shrink-0 text-xs tabular-nums ${muted}`}>{places.length}</span>
        <ChevronDown
          size={16}
          className={`shrink-0 transition-transform duration-200 ${muted} ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <ul className={`border-t ${box} divide-y ${divider}`}>
          {places.map((p) => (
            <li key={p.placeId}>
              <button
                type="button"
                onClick={() => void choose(p)}
                className={`w-full flex items-center gap-3 px-3.5 py-3 text-left ${row}`}
              >
                <MapPin size={16} className={`shrink-0 ${muted}`} />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm truncate">{p.name}</span>
                  {p.secondary && (
                    <span className={`block text-xs truncate ${muted}`}>{p.secondary}</span>
                  )}
                </span>
                {loading === p.placeId ? (
                  <Loader2 size={16} className={`shrink-0 animate-spin ${muted}`} />
                ) : picked === p.placeId ? (
                  <Check size={16} className="shrink-0" />
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

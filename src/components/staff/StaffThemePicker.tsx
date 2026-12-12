// The theme picker on the staff store-setup pages. store_themes.preview_url
// points at old Lovable-era images that no longer load, so each card is drawn
// from the theme's own definition (THEMES): its real background, accent,
// sample brand name, mood line and description, the same swatch sellers see
// on /store/theme.
import { Check } from "lucide-react";
import { readableTextColor } from "@/components/store-themes/colors";
import { THEMES, type Theme as ThemeDef } from "@/components/store-themes/types";

export type StaffTheme = { id: string; name: string; slug?: string };

const BY_ID = new Map<string, ThemeDef>(THEMES.map((t) => [t.id, t]));

export function StaffThemePicker({
  themes,
  value,
  onChange,
  allowNone = false,
}: {
  themes: StaffTheme[];
  value: string | null;
  onChange: (id: string | null) => void;
  allowNone?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {allowNone ? (
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-pressed={!value}
          className={`flex min-h-[176px] flex-col items-center justify-center rounded-2xl border-2 border-dashed p-3 text-center text-sm ${
            !value
              ? "border-emerald-800 bg-emerald-50 text-emerald-900"
              : "border-stone-300 text-stone-500"
          }`}
        >
          <span className="font-medium">Choose later</span>
          <span className="mt-1 text-xs">The client can pick one in their dashboard</span>
        </button>
      ) : null}
      {themes.map((t) => {
        const def = t.slug ? BY_ID.get(t.slug) : undefined;
        const selected = value === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t.id)}
            aria-pressed={selected}
            className={`relative flex flex-col overflow-hidden rounded-2xl border bg-white p-2 text-left transition active:scale-[0.99] ${
              selected
                ? "border-emerald-800 ring-2 ring-emerald-800"
                : "border-stone-200 md:hover:border-stone-300"
            }`}
          >
            <Swatch def={def} />
            <div className="px-1 pb-1 pt-2.5">
              <p className="truncate text-sm font-semibold text-stone-900">{def?.name ?? t.name}</p>
              {def ? (
                <>
                  <p className="truncate text-[10px] font-medium uppercase tracking-[0.1em] text-stone-500">
                    {def.eyebrow}
                  </p>
                  <p className="mt-1.5 line-clamp-2 text-xs leading-4 text-stone-600">
                    {def.description}
                  </p>
                </>
              ) : null}
            </div>
            {selected ? (
              <span className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full bg-emerald-800 text-white shadow">
                <Check size={14} strokeWidth={3} />
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** The theme's real page colour with its accent and sample brand on it. */
function Swatch({ def }: { def?: ThemeDef }) {
  if (!def) return <div className="h-24 rounded-xl bg-stone-100" />;
  const ink = readableTextColor(def.background);
  return (
    <div
      className="flex h-24 flex-col justify-between rounded-xl p-3 ring-1 ring-inset ring-black/5"
      style={{ background: def.background }}
    >
      <span
        className="truncate text-[10px] font-semibold uppercase tracking-[0.18em]"
        style={{ color: ink, opacity: 0.7 }}
      >
        {def.demoBrand}
      </span>
      <span className="h-2 w-10 rounded-full" style={{ background: def.accent }} />
    </div>
  );
}

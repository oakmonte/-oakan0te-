// Shared bits for the staff back-office (/staff/*). Plain neutral styling: the
// back-office sits on the fixed-white "marketing" surface (see surface.ts), not
// on the seller dashboard's --sd-* tokens.
import { useState, type ReactNode } from "react";
import { staffApi } from "@/lib/staff-api";

export function Card({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-[0_1px_0_rgba(28,25,23,0.03)] sm:p-5">
      {title ? <h2 className="mb-3 text-sm font-semibold text-stone-900">{title}</h2> : null}
      {children}
    </section>
  );
}

/** Page title with an optional line of context and an action on the right. */
export function PageHeader({
  title,
  hint,
  action,
}: {
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-end gap-3">
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900">{title}</h1>
        {hint ? <p className="mt-1 text-sm leading-snug text-stone-500">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

const AVATAR_TINTS = [
  "bg-emerald-100 text-emerald-900",
  "bg-amber-100 text-amber-900",
  "bg-sky-100 text-sky-900",
  "bg-rose-100 text-rose-900",
  "bg-violet-100 text-violet-900",
  "bg-stone-200 text-stone-800",
];

/** Initials on a soft tint that is the same colour for the same person every time. */
export function Avatar({
  seed,
  label,
  size = "md",
}: {
  seed: string;
  label: string;
  size?: "sm" | "md";
}) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const initials =
    label
      .replace(/^@/, "")
      .split(/[\s._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?";
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${AVATAR_TINTS[h % AVATAR_TINTS.length]} ${size === "sm" ? "h-8 w-8 text-xs" : "h-10 w-10 text-sm"}`}
    >
      {initials}
    </span>
  );
}

/** "4m", "3h", "2d" -- short enough for a phone row. */
export function ago(iso: string | null | undefined): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.round(hrs / 24)}d`;
}

/** How long someone has waited, as a colour: calm under an hour, amber under a day, red after. */
export function waitTone(iso: string): string {
  const hrs = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  if (hrs >= 24) return "bg-red-50 text-red-700 ring-red-200";
  if (hrs >= 1) return "bg-amber-50 text-amber-800 ring-amber-200";
  return "bg-emerald-50 text-emerald-800 ring-emerald-200";
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-1 sm:flex-row sm:gap-3">
      <dt className="w-40 shrink-0 text-xs text-stone-500">{label}</dt>
      <dd className="break-all text-sm text-stone-900">{children ?? "—"}</dd>
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      {children}
    </p>
  );
}

export const inputClass =
  "w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-base text-stone-900 placeholder:text-stone-400 focus:border-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-800/15 sm:text-sm";

export const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-900 px-4 py-2 text-sm font-medium text-white transition active:scale-[0.98] active:bg-emerald-950 disabled:opacity-40 sm:min-h-10";

export const secondaryButtonClass =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-900 transition active:scale-[0.98] active:bg-stone-100 disabled:opacity-40 sm:min-h-10";

/** Mints a one-time sign-in link for a seller's account (audit-logged
 *  server-side) and shows it to copy into a PRIVATE window. Opening it in this
 *  window would sign the staff member out of their own account. */
export function OpenAsClient({ userId }: { userId: string }) {
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const mint = async () => {
    setBusy(true);
    setError(null);
    try {
      const { token_hash } = await staffApi<{ token_hash: string }>("/api/staff/open-as", {
        method: "POST",
        body: { user_id: userId },
      });
      // In the fragment, so it never reaches a server log or a Referer.
      setLink(`${window.location.origin}/staff-open#t=${encodeURIComponent(token_hash)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create a link");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-2">
      {!link ? (
        <button type="button" onClick={mint} disabled={busy} className={secondaryButtonClass}>
          {busy ? "Creating link…" : "Open as client"}
        </button>
      ) : (
        <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <p>
            Copy this into a <strong>private / incognito window</strong> to work in the client's
            dashboard. It works once and expires within the hour. Don't open it here: it would sign
            you out of your staff account.
          </p>
          <div className="flex gap-2">
            <input
              readOnly
              value={link}
              className={inputClass}
              onFocus={(e) => e.target.select()}
            />
            <button type="button" onClick={copy} className={buttonClass}>
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}

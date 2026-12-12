import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import {
  buttonClass,
  Card,
  ErrorNote,
  inputClass,
  secondaryButtonClass,
} from "@/components/staff/staff-ui";
import { staffApi, when } from "@/lib/staff-api";

// Admins only (the API refuses everyone else): who is on the staff team, and
// the one-time links each person uses to set -- or reset -- their password.
export const Route = createFileRoute("/staff/team")({
  component: StaffTeam,
});

type Member = {
  user_id: string;
  role: "admin" | "support";
  email: string | null;
  staff_login: boolean;
  has_password: boolean;
  last_sign_in_at: string | null;
  is_you: boolean;
};

type Minted = { name: string; role: string; link: string };

function StaffTeam() {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState<"support" | "admin">("support");
  const [busy, setBusy] = useState(false);
  const [minted, setMinted] = useState<Minted | null>(null);
  const [copied, setCopied] = useState(false);

  const load = () =>
    staffApi<{ members: Member[] }>("/api/staff/team")
      .then((d) => setMembers(d.members))
      .catch((err: Error) => setError(err.message));

  useEffect(() => {
    void load();
  }, []);

  const mint = async (forName: string, forRole: "support" | "admin") => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const res = await staffApi<{ name: string; role: string; token_hash: string }>(
        "/api/staff/team",
        { method: "POST", body: { name: forName, role: forRole } },
      );
      setMinted({
        name: res.name,
        role: res.role,
        link: `${window.location.origin}/staff-setup#t=${encodeURIComponent(res.token_hash)}`,
      });
      setName("");
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not make the link");
    } finally {
      setBusy(false);
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    void mint(name.trim().toLowerCase(), role);
  };

  const remove = async (m: Member) => {
    if (!window.confirm(`Take ${m.email} off the staff team?`)) return;
    try {
      await staffApi(`/api/staff/team?user_id=${m.user_id}`, { method: "DELETE" });
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove them");
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight">Team</h1>
      <ErrorNote>{error}</ErrorNote>

      {minted ? (
        <Card title={`Setup link for ${minted.name} (${minted.role})`}>
          <p className="mb-2 text-sm text-stone-600">
            Send this to {minted.name} privately (WhatsApp is fine). It works once and expires soon.
            They open it, choose their own password, then sign in at /staff with the name{" "}
            <strong>{minted.name}</strong>.
          </p>
          <div className="flex gap-2">
            <input readOnly value={minted.link} className={inputClass} aria-label="Setup link" />
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() =>
                void navigator.clipboard.writeText(minted.link).then(() => setCopied(true))
              }
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </Card>
      ) : null}

      <Card title="Add someone">
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs text-stone-500">
            Name they'll sign in with
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="judah"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={inputClass}
            />
          </label>
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs text-stone-500">
            Role
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as "support" | "admin")}
              className={inputClass}
            >
              <option value="support">Support — inbox, lookup, new stores</option>
              <option value="admin">Admin — also payouts, open-as-client, team</option>
            </select>
          </label>
          <button type="submit" disabled={busy || !name.trim()} className={buttonClass}>
            {busy ? "Making link…" : "Add & make setup link"}
          </button>
        </form>
      </Card>

      <ul className="divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white">
        {(members ?? []).map((m) => {
          const short = m.staff_login ? m.email?.split("@")[0] : m.email;
          return (
            <li key={m.user_id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">
                  {short} {m.is_you ? <span className="text-stone-400">(you)</span> : null}
                </div>
                <div className="text-xs text-stone-500">
                  {m.role}
                  {m.staff_login && !m.has_password ? " · hasn't set a password yet" : ""}
                  {m.last_sign_in_at ? ` · last in ${when(m.last_sign_in_at)}` : ""}
                </div>
              </div>
              {m.staff_login && short ? (
                <button
                  type="button"
                  disabled={busy}
                  className={secondaryButtonClass}
                  onClick={() => void mint(short, m.role)}
                >
                  {m.has_password ? "Reset password link" : "New setup link"}
                </button>
              ) : null}
              {!m.is_you ? (
                <button
                  type="button"
                  className="text-xs text-red-700 underline"
                  onClick={() => void remove(m)}
                >
                  Remove
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

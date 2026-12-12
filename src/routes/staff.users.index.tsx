import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import {
  Avatar,
  buttonClass,
  ErrorNote,
  inputClass,
  PageHeader,
} from "@/components/staff/staff-ui";
import { staffApi, when } from "@/lib/staff-api";

// Find an account by email, username, name, user id, or a store's link or name.
export const Route = createFileRoute("/staff/users/")({
  component: StaffLookup,
});

type UserHit = {
  id: string;
  username: string | null;
  name: string | null;
  email: string | null;
  created_at: string | null;
  stores: { id: string; name: string; handle: string }[];
};

function StaffLookup() {
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<UserHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async (e: FormEvent) => {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const data = await staffApi<{ users: UserHit[] }>(
        `/api/staff/users?q=${encodeURIComponent(q.trim())}`,
      );
      setUsers(data.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Lookup" hint="Find any account, seller or store." />
      <form onSubmit={search} className="flex gap-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Email, username, name, store link…"
          className={inputClass}
          autoFocus
          enterKeyHint="search"
        />
        <button type="submit" disabled={busy || q.trim().length < 2} className={buttonClass}>
          {busy ? "…" : "Search"}
        </button>
      </form>
      <ErrorNote>{error}</ErrorNote>
      {users === null ? (
        <p className="px-1 text-sm text-stone-500">
          Search by email, @username, name, a store's name or link, or a user id.
        </p>
      ) : null}
      {users !== null && users.length === 0 ? (
        <p className="px-1 text-sm text-stone-500">No matches.</p>
      ) : null}
      {users && users.length > 0 ? (
        <ul className="space-y-2">
          {users.map((u) => {
            const label = u.name || u.username || u.email || "No profile";
            return (
              <li key={u.id}>
                <Link
                  to="/staff/users/$userId"
                  params={{ userId: u.id }}
                  className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3.5 py-3 transition active:bg-stone-50 md:hover:border-stone-300"
                >
                  <Avatar seed={u.id} label={label} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="truncate text-[15px] font-medium">{label}</span>
                      {u.username ? (
                        <span className="shrink-0 text-xs text-stone-500">@{u.username}</span>
                      ) : null}
                    </div>
                    <p className="truncate text-sm text-stone-500">{u.email ?? u.id}</p>
                    {u.stores.length > 0 ? (
                      <p className="mt-1 flex flex-wrap gap-1">
                        {u.stores.map((st) => (
                          <span
                            key={st.id}
                            className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-900 ring-1 ring-inset ring-emerald-200"
                          >
                            {st.name}
                          </span>
                        ))}
                      </p>
                    ) : null}
                  </div>
                  <span className="shrink-0 self-start pt-0.5 text-xs text-stone-400">
                    {when(u.created_at).split(",").slice(0, 2).join(",")}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

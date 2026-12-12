import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Avatar, ago, ErrorNote, PageHeader, waitTone } from "@/components/staff/staff-ui";
import { needsReply, useStaffInbox } from "@/lib/staff-inbox-store";

// The support inbox: every user-to-support thread, the ones waiting on a
// reply first. The data is shared with the nav badge (staff-inbox-store.ts).
export const Route = createFileRoute("/staff/")({
  component: StaffInbox,
});

function StaffInbox() {
  const { threads, error } = useStaffInbox();
  const [filter, setFilter] = useState<"open" | "all">("open");

  const open = needsReply(threads);
  const shown = filter === "open" ? open : [...(threads ?? [])].sort(byNewest);
  const oldest = open[0];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Inbox"
        hint={
          threads === null
            ? "Loading…"
            : open.length === 0
              ? "You're all caught up."
              : `${open.length} waiting · longest ${ago(oldest?.last_at)}`
        }
      />

      <div className="inline-flex rounded-full bg-stone-200/60 p-1 text-sm" role="tablist">
        {(["open", "all"] as const).map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={`min-h-9 rounded-full px-4 transition ${filter === f ? "bg-white font-medium text-stone-900 shadow-sm" : "text-stone-600"}`}
          >
            {f === "open" ? `Needs reply · ${open.length}` : `Everyone · ${threads?.length ?? 0}`}
          </button>
        ))}
      </div>

      <ErrorNote>{error}</ErrorNote>

      {threads === null && !error ? (
        <ul className="space-y-2" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className="h-[72px] animate-pulse rounded-2xl bg-stone-200/60" />
          ))}
        </ul>
      ) : null}

      {threads !== null && shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 px-6 py-12 text-center">
          <p className="text-base font-medium text-stone-800">
            {filter === "open" ? "Nothing waiting on a reply" : "No support threads yet"}
          </p>
          <p className="mt-1 text-sm text-stone-500">
            {filter === "open"
              ? "New messages appear here by themselves."
              : "Customers' messages will show up here."}
          </p>
        </div>
      ) : null}

      <ul className="space-y-2">
        {shown.map((t) => {
          const label = t.name || t.username || t.email || t.user_id;
          const waiting = t.awaiting > 0;
          return (
            <li key={t.user_id}>
              <Link
                to="/staff/inbox/$userId"
                params={{ userId: t.user_id }}
                className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3.5 py-3 transition active:bg-stone-50 md:hover:border-stone-300"
              >
                <Avatar seed={t.user_id} label={label} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span
                      className={`truncate text-[15px] ${waiting ? "font-semibold" : "font-medium"}`}
                    >
                      {label}
                    </span>
                    {t.username && t.name ? (
                      <span className="hidden truncate text-xs text-stone-500 sm:inline">
                        @{t.username}
                      </span>
                    ) : null}
                  </div>
                  <p
                    className={`truncate text-sm ${waiting ? "text-stone-800" : "text-stone-500"}`}
                  >
                    {t.last_sender === "support" ? "You: " : ""}
                    {t.last_body}
                  </p>
                </div>
                {waiting ? (
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${waitTone(t.last_at)}`}
                  >
                    {ago(t.last_at)}
                  </span>
                ) : (
                  <span className="shrink-0 text-xs text-stone-400">{ago(t.last_at)}</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const byNewest = (x: { last_at: string }, y: { last_at: string }) =>
  y.last_at.localeCompare(x.last_at);

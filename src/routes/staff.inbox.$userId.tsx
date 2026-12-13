import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { BackButton } from "@/components/BackButton";
import { buttonClass, ErrorNote, inputClass } from "@/components/staff/staff-ui";
import { supportMessageKind } from "@/lib/chat/model";
import type { Json } from "@/lib/integrations/my-supabase/types";
import { staffApi, when } from "@/lib/staff-api";

// One support thread, and a reply as Oakmonte Support. The user sees it in
// their Messages, in the support conversation, like any other support reply.
export const Route = createFileRoute("/staff/inbox/$userId")({
  component: StaffThread,
});

// One tap drops a starter into the box; staff finish it before sending.
const QUICK_REPLIES = [
  "Hi! Thanks for reaching out — I'm looking into this now.",
  "Sorry about this. Could you share your order number and a photo?",
  "I've sorted this for you. Let us know if anything else comes up.",
  "I've passed this to the seller and will update you as soon as they reply.",
];

type InboxThread = { user_id: string; awaiting: number; last_at: string };

type Message = {
  id: string;
  body: string | null;
  sender: "user" | "support";
  created_at: string;
  media_url: string | null;
  media_path: string | null;
  media_meta: Json | null;
};

function StaffThread() {
  const { userId } = Route.useParams();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [nextId, setNextId] = useState<string | null | undefined>(undefined);
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    setMessages(null);
    setNextId(undefined);
    setDraft("");
    const load = () =>
      staffApi<{ messages: Message[] }>(`/api/staff/support/${userId}`)
        .then((data) => setMessages(data.messages))
        .catch((err: Error) => setError(err.message));
    void load();
    // The customer may still be typing: pick up their follow-ups.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [userId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      const { message } = await staffApi<{ message: Message }>(`/api/staff/support/${userId}`, {
        method: "POST",
        body: { body: draft },
      });
      setMessages((prev) => [...(prev ?? []), message]);
      setDraft("");
      // Line up the next person waiting, longest wait first.
      staffApi<{ threads: InboxThread[] }>("/api/staff/inbox")
        .then(({ threads }) => {
          const next = threads
            .filter((t) => t.awaiting > 0 && t.user_id !== userId)
            .sort((x, y) => x.last_at.localeCompare(y.last_at))[0];
          setNextId(next?.user_id ?? null);
        })
        .catch(() => setNextId(null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send");
    } finally {
      setSending(false);
    }
  };

  // Enter sends on a keyboard; Shift+Enter is a new line. On a phone Enter
  // stays a new line (the Send button is right there).
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    if (window.matchMedia("(pointer: coarse)").matches && !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <BackButton to={{ to: "/staff" }} alwaysShow className="text-stone-900" />
        <h1 className="text-xl font-semibold tracking-tight">Conversation</h1>
        <Link
          to="/staff/users/$userId"
          params={{ userId }}
          className="ml-auto rounded-full border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700"
        >
          Account & orders
        </Link>
      </div>

      <ErrorNote>{error}</ErrorNote>
      {messages === null && !error ? <p className="text-sm text-stone-500">Loading…</p> : null}

      <div className="space-y-2 rounded-2xl border border-stone-200 bg-white p-4">
        {(messages ?? []).map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.sender === "support" ? "items-end" : "items-start"}`}
          >
            <div
              className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ${
                m.sender === "support" ? "bg-emerald-900 text-white" : "bg-stone-100"
              }`}
            >
              {m.media_url && supportMessageKind(m) === "audio" ? (
                // A voice note from the user (support chat records them now).
                <audio src={m.media_url} controls preload="metadata" className="mb-1 max-w-full" />
              ) : m.media_url ? (
                <a href={m.media_url} target="_blank" rel="noreferrer">
                  <img
                    src={m.media_url}
                    alt="Photo from the user"
                    className="mb-1 max-h-64 rounded-lg"
                    loading="lazy"
                  />
                </a>
              ) : null}
              {m.body}
            </div>
            <span className="mt-0.5 text-[11px] text-stone-400">
              {m.sender === "support" ? "Support · " : ""}
              {when(m.created_at)}
            </span>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {nextId !== undefined ? (
        <div className="flex items-center gap-3 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-900">
          <span>Sent.</span>
          {nextId ? (
            <button
              type="button"
              className="ml-auto font-medium underline"
              onClick={() => navigate({ to: "/staff/inbox/$userId", params: { userId: nextId } })}
            >
              Next waiting →
            </button>
          ) : (
            <Link to="/staff" className="ml-auto font-medium underline">
              Inbox is clear — back to inbox
            </Link>
          )}
        </div>
      ) : null}

      {/* Pinned above the phone tab bar so the box is always under the thumb. */}
      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] -mx-4 space-y-2 border-t border-stone-200 bg-[#f7f5f0]/95 px-4 pb-3 pt-3 backdrop-blur md:bottom-0 md:mx-0 md:rounded-2xl md:border md:px-3">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {QUICK_REPLIES.map((text) => (
            <button
              key={text}
              type="button"
              onClick={() => {
                setDraft((d) => (d.trim() ? `${d.trimEnd()} ${text}` : text));
                boxRef.current?.focus();
              }}
              className="max-w-[16rem] shrink-0 truncate rounded-full border border-stone-300 bg-white px-3 py-1 text-xs text-stone-700"
              title={text}
            >
              {text}
            </button>
          ))}
        </div>

        <form onSubmit={send} className="flex items-end gap-2">
          <textarea
            ref={boxRef}
            onKeyDown={onKeyDown}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={3}
            maxLength={4000}
            placeholder="Reply as Oakmonte Support…"
            className={inputClass}
          />
          <button type="submit" disabled={sending || !draft.trim()} className={buttonClass}>
            {sending ? "Sending…" : "Send"}
          </button>
        </form>
      </div>
    </div>
  );
}

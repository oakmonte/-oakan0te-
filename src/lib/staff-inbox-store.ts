// One shared copy of the support inbox, so the nav badge and the inbox page
// read the same fetch instead of each pulling up to 20,000 messages.
import { useSyncExternalStore } from "react";
import { staffApi } from "@/lib/staff-api";

export type StaffThread = {
  user_id: string;
  username: string | null;
  name: string | null;
  email: string | null;
  last_body: string;
  last_sender: string;
  last_at: string;
  awaiting: number;
};

type State = { threads: StaffThread[] | null; error: string | null };

let state: State = { threads: null, error: null };
const listeners = new Set<() => void>();
let inflight: Promise<void> | null = null;
let timer: number | null = null;

function set(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

export function refreshInbox(): Promise<void> {
  if (inflight) return inflight;
  inflight = staffApi<{ threads: StaffThread[] }>("/api/staff/inbox")
    .then((data) => set({ threads: data.threads, error: null }))
    .catch((err: Error) => set({ ...state, error: err.message }))
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function onVisible() {
  if (document.visibilityState === "visible") void refreshInbox();
}

function start() {
  void refreshInbox();
  // New complaints show up without a reload: every 20s while the tab is in
  // front, and straight away when staff come back to it.
  timer = window.setInterval(onVisible, 20_000);
  document.addEventListener("visibilitychange", onVisible);
}

function stop() {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
  document.removeEventListener("visibilitychange", onVisible);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

const serverState: State = { threads: null, error: null };

export function useStaffInbox(): State {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => serverState,
  );
}

/** Threads whose last word is the customer's, longest-waiting first. */
export function needsReply(threads: StaffThread[] | null): StaffThread[] {
  return (threads ?? [])
    .filter((t) => t.awaiting > 0)
    .sort((x, y) => x.last_at.localeCompare(y.last_at));
}

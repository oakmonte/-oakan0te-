// Which of their stores a seller is working in.
//
// One value for the whole app: the dashboard's switcher, every /store screen
// and the header authedFetch sends (STORE_HEADER) all read it here, so what's
// on screen and what the server acts on can't be two different stores.
//
// Kept per account -- a phone two sellers share must not hand one of them the
// other's pick. localStorage remembers it for the next visit; sessionStorage
// is asked first, so two tabs can each stay on their own store.

/** Sent on every signed-in request. The server only ever honours it for a
 *  store the caller owns (requireOwnStore). */
export const STORE_HEADER = "X-Oak-Store";

const KEY = "oak_active_store";
const CHANGED = "oak:active-store";

type Saved = { user: string; store: string };

function read(storage: () => Storage, userId: string): string | null {
  try {
    const saved = JSON.parse(storage().getItem(KEY) ?? "null") as Partial<Saved> | null;
    return saved?.user === userId && typeof saved.store === "string" ? saved.store : null;
  } catch {
    return null; // Storage blocked, or not ours.
  }
}

// What was picked while storage is unavailable (Safari private browsing).
let memory: Saved | null = null;

/** The store `userId` picked, or null when they never have (their oldest). */
export function savedActiveStore(userId: string): string | null {
  const here = read(() => sessionStorage, userId);
  if (here) return here;
  const last = read(() => localStorage, userId);
  // This tab stays on it from now on, whatever another tab switches to.
  if (last) pinTab(userId, last);
  return last ?? (memory?.user === userId ? memory.store : null);
}

/** Holds this tab on a store without making it the one the next visit opens. */
export function pinTab(userId: string, storeId: string) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ user: userId, store: storeId }));
  } catch {
    // Storage blocked: `memory` and the oldest-store default still hold.
  }
}

export function saveActiveStore(userId: string, storeId: string) {
  if (savedActiveStore(userId) === storeId && memory?.store === storeId) return;
  memory = { user: userId, store: storeId };
  const value = JSON.stringify(memory);
  for (const storage of [() => sessionStorage, () => localStorage]) {
    try {
      storage().setItem(KEY, value);
    } catch {
      // `memory` carries it for this visit.
    }
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** Forgets a pick that no longer names one of the account's stores. */
export function clearActiveStore() {
  memory = null;
  for (const storage of [() => sessionStorage, () => localStorage]) {
    try {
      storage().removeItem(KEY);
    } catch {
      // Nothing was saved there either.
    }
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function onActiveStoreChange(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener);
  return () => window.removeEventListener(CHANGED, listener);
}

/** The store to show, out of the ones the account owns (oldest first):
 *  the picked one, else the oldest. `pending` when the picked one isn't in a
 *  list that may be out of date -- showing the oldest meanwhile would put one
 *  store on screen while requests go to the other.
 *
 *  `readFor` is what was picked when the list was read from the server
 *  (undefined: not read yet, only remembered). A list read before the pick
 *  can't say the store is gone: a store just created isn't in the list the
 *  rest of the app already holds, and calling it stale dropped the seller back
 *  into their old store. */
export function resolveActiveStore<T extends { id: string }>(
  stores: T[],
  picked: string | null,
  readFor: string | null | undefined,
): { store: T | null; pending: boolean; stale: boolean } {
  const match = picked ? stores.find((s) => s.id === picked) : undefined;
  if (match) return { store: match, pending: false, stale: false };
  if (picked && readFor !== picked) return { store: null, pending: true, stale: false };
  return { store: stores[0] ?? null, pending: false, stale: !!picked };
}

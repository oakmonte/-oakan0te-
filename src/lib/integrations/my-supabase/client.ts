import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { MY_SUPABASE_URL, MY_SUPABASE_PUBLISHABLE_KEY } from "./config";
import type { Database } from "./types";

function isNewKey(v: string) {
  return v.startsWith("sb_publishable_") || v.startsWith("sb_secret_");
}

function createSupabaseFetch(key: string): typeof fetch {
  return (input, init) => {
    // No connection: fail at once. postgrest-js retries a failed read three
    // times (1 s, 2 s, 4 s), so every screen sat ~7 s on its skeleton before
    // showing what it remembered. An abort is the one failure it doesn't retry.
    if (isOffline()) return Promise.reject(new DOMException("Offline", "AbortError"));
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, k) => headers.set(k, value));
    }
    if (isNewKey(key) && headers.get("Authorization") === `Bearer ${key}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", key);
    return fetch(input, { ...init, headers });
  };
}

/** `storageKey` gives a client its own session, separate from the app's --
 *  the storefront's buyer identity (lib/buyer-session.ts) uses one. */
export function createMySupabaseClient(storageKey?: string) {
  const client = createClient<Database>(MY_SUPABASE_URL, MY_SUPABASE_PUBLISHABLE_KEY, {
    global: { fetch: createSupabaseFetch(MY_SUPABASE_PUBLISHABLE_KEY) },
    auth: {
      ...(storageKey ? { storageKey } : {}),
      storage: typeof window !== "undefined" ? window.localStorage : undefined,
      persistSession: true,
      autoRefreshToken: true,
      // auth-js still defaults to the implicit grant, which returns the access
      // AND refresh token in the URL fragment of /auth/callback — so they land
      // in browser history, and any script or extension on the page can read
      // them off the URL. PKCE returns a single-use code in the query string
      // instead and exchanges it with a verifier this client never exposes.
      flowType: "pkce",
      // signInWithPasskey/registerPasskey throw a descriptive error at call
      // time unless this is on. Passkeys are how the installed app gets a
      // one-tap sign-in at all: they live in the platform keychain rather
      // than in localStorage, so unlike a session they are not trapped on one
      // side of the website/installed-app storage boundary.
      experimental: { passkey: true },
    },
  });
  if (typeof window !== "undefined") keepSessionOffline(client, storageKey ?? DEFAULT_STORAGE_KEY);
  return client;
}

/** True when the phone says it has no connection at all. */
export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

const DEFAULT_STORAGE_KEY = `sb-${new URL(MY_SUPABASE_URL).hostname.split(".")[0]}-auth-token`;

/** The session saved on this phone, as auth-js stored it (no network). */
function storedSession(key: string): Session | null {
  try {
    const raw = window.localStorage.getItem(key);
    const s = raw ? (JSON.parse(raw) as Session) : null;
    return s?.access_token && s.user?.id ? s : null;
  } catch {
    return null;
  }
}

// Offline, getSession() must not wait on a token refresh. An access token
// lasts an hour, so reopening the app later means auth-js refreshes it first,
// and with no connection it retries for ~30 s and then answers "no session":
// the app sat on a loading screen and then showed the sign-in page, as if the
// seller had no account. The refresh token is still saved and still good, so
// while the phone is offline we answer with the saved session (screens show
// what they remembered; requests fail as they would anyway) and auth-js
// refreshes as normal once the connection is back.
function keepSessionOffline(client: SupabaseClient<Database>, key: string) {
  const auth = client.auth;
  const getSession = auth.getSession.bind(auth);
  auth.getSession = (async () => {
    if (isOffline()) {
      const session = storedSession(key);
      if (session) return { data: { session }, error: null };
    }
    return getSession();
  }) as typeof auth.getSession;
}

export type MySupabaseClient = ReturnType<typeof createMySupabaseClient>;

/** No session, no storage, no refresh: for public reads on the server (the
 *  storefront loader). Runs as `anon`, so it sees exactly what a signed-out
 *  visitor's browser would -- never a private column. */
export function createMyAnonClient(): MySupabaseClient {
  return createClient<Database>(MY_SUPABASE_URL, MY_SUPABASE_PUBLISHABLE_KEY, {
    global: { fetch: createSupabaseFetch(MY_SUPABASE_PUBLISHABLE_KEY) },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }) as MySupabaseClient;
}

let _client: ReturnType<typeof createMySupabaseClient> | undefined;

// Import like: import { supabase } from "@/integrations/my-supabase/client";
export const supabase = new Proxy({} as ReturnType<typeof createMySupabaseClient>, {
  get(_, prop, receiver) {
    if (!_client) _client = createMySupabaseClient();
    return Reflect.get(_client, prop, receiver);
  },
});

import type { SupabaseClient } from "@supabase/supabase-js";
import { savedActiveStore, STORE_HEADER } from "@/lib/active-store";
import { supabase } from "@/lib/integrations/my-supabase/client";

/** Attaches the caller's Supabase access token to an `api.*` request.
 *
 *  The session lives in localStorage, not a cookie, so it is NOT sent
 *  automatically — a server handler running on the service-role key has no way
 *  to know who is asking unless the token is attached here. */
export async function authedFetch(
  input: string,
  init: RequestInit = {},
  /** Whose session to send. The storefront's buyer identity (buyer-session.ts)
   *  passes its own client; everything else uses the app's. */
  client: Pick<SupabaseClient, "auth"> = supabase,
) {
  // Never attach the session token to a cross-origin URL. Every caller passes
  // a literal /api/... path today, so this is a guard against the next caller
  // that builds a URL from config or from a server-supplied value.
  const target = new URL(input, window.location.origin);
  if (target.origin !== window.location.origin) {
    throw new Error(`authedFetch refuses to send credentials to ${target.origin}`);
  }

  const { data } = await client.auth.getSession();
  const headers = new Headers(init.headers);
  if (data.session?.access_token) {
    headers.set("Authorization", `Bearer ${data.session.access_token}`);
    // Which of their stores the seller is in. Theirs only: a storefront's
    // buyer session (its own client) has no store.
    const store = client === supabase ? savedActiveStore(data.session.user.id) : null;
    if (store) headers.set(STORE_HEADER, store);
  }
  return fetch(input, { ...init, headers });
}

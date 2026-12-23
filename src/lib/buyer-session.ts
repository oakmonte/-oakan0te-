import { createContext, useContext, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMySupabaseClient, supabase } from "@/lib/integrations/my-supabase/client";
import { setChatClient } from "@/lib/chat/db";
import { toast } from "sonner";
import { useSession } from "@/hooks/use-session";
import {
  BUYER_RETURN_PARAM,
  rememberBuyerReturn,
  BUYER_STATE_PREFIX,
  GOOGLE_CLIENT_ID,
  buyerRelayOrigin,
  encodeBuyerReturn,
  randomToken,
  sha256Hex,
} from "@/lib/oauth-shared";

/** Who a visitor is on a store's website, for chatting with the seller.
 *
 *  - Signed in with a real account, on someone else's store: themselves.
 *  - Signed out: an anonymous buyer (Supabase anonymous sign-in), kept in its
 *    own storage slot so it never touches the app's session.
 *  - The seller on their OWN website or preview: also that anonymous buyer,
 *    so they see exactly what a customer sees and their enquiries land in
 *    their own inbox as customer-xxxxxx -- without being signed out of the
 *    store they're running.
 *
 *  While a storefront is mounted, chat runs on whichever client that is
 *  (setChatClient); it reverts on unmount. */

const BUYER_STORAGE_KEY = "oakmonte-buyer-auth";

/** Fired on window once a buyer has signed in (and their things moved over). */
const BUYER_CHANGED = "oakmonte:buyer-changed";

let buyerClient: SupabaseClient | null = null;
function getBuyerClient(): SupabaseClient {
  if (!buyerClient) {
    buyerClient = createMySupabaseClient(BUYER_STORAGE_KEY) as unknown as SupabaseClient;
    // Back from Google or Apple? Finish signing in (signInBuyerWith*).
    if (typeof window !== "undefined") void finishBuyerOAuth(buyerClient);
  }
  return buyerClient;
}

export type StorefrontBuyer = {
  /** The buyer's user id; null until known (or if sign-in failed). */
  me: string | null;
  anonymous: boolean;
  ready: boolean;
  error: string | null;
};

const NOT_READY: StorefrontBuyer = { me: null, anonymous: false, ready: false, error: null };

export function useStorefrontBuyer(ownerId: string | null): StorefrontBuyer {
  const { user, loading } = useSession();
  const [buyer, setBuyer] = useState<StorefrontBuyer>(NOT_READY);

  const realBuyer = !!user && !user.is_anonymous && user.id !== ownerId;

  useEffect(() => {
    if (loading || !ownerId) return;
    let cancelled = false;

    if (realBuyer && user) {
      setChatClient(supabase as unknown as SupabaseClient);
      setBuyer({ me: user.id, anonymous: false, ready: true, error: null });
      return;
    }

    const client = getBuyerClient();
    setChatClient(client);
    // A buyer signing in (or out) here switches who they are at once, so
    // chat and offers don't keep sending as the anonymous buyer they were.
    // Switching on BUYER_CHANGED, not auth's SIGNED_IN, so the lists reload
    // after the anonymous buyer's orders have been carried over, not before.
    const onChange = () => {
      void client.auth.getSession().then(({ data }) => {
        if (!cancelled) {
          setBuyer({
            me: data.session?.user.id ?? null,
            anonymous: true,
            ready: true,
            error: null,
          });
        }
      });
    };
    window.addEventListener(BUYER_CHANGED, onChange);
    void (async () => {
      const { data } = await client.auth.getSession();
      let session = data.session;
      if (!session) {
        const { data: signedIn, error } = await client.auth.signInAnonymously();
        if (error) {
          if (!cancelled) setBuyer({ ...NOT_READY, ready: true, error: error.message });
          return;
        }
        session = signedIn.session;
      }
      if (!cancelled) {
        setBuyer({ me: session?.user.id ?? null, anonymous: true, ready: true, error: null });
      }
    })();

    return () => {
      cancelled = true;
      window.removeEventListener(BUYER_CHANGED, onChange);
      setChatClient(null);
    };
  }, [loading, ownerId, realBuyer, user]);

  return buyer;
}

/** The storefront's buyer plus what lets a product page open the store's
 *  Messages tab after an enquiry is sent. */
export type StorefrontChat = StorefrontBuyer & {
  ownerId: string | null;
  storeName: string | null;
  /** Off when the seller turned that part of their website off. */
  feedEnabled: boolean;
  messagesEnabled: boolean;
  openMessages: () => void;
  /** After the buyer sends the seller something: a signed-out buyer is asked
   *  to sign in, so the reply can reach them. "chat" asks once per visit. */
  afterSend: (what: "enquiry" | "offer" | "chat") => void;
};

export const StorefrontChatContext = createContext<StorefrontChat | null>(null);

export function useStorefrontChat(): StorefrontChat | null {
  return useContext(StorefrontChatContext);
}

/** The session a storefront request (an offer, say) must be sent with, to
 *  match who useStorefrontBuyer says the visitor is: the anonymous buyer for a
 *  signed-out visitor or the seller on their own store, else the app's own
 *  session. Pass to authedFetch as its client. Sending the app session here
 *  made a seller's own offer read as "your own piece". */
export function storefrontAuthClient(chat: StorefrontChat | null): Pick<SupabaseClient, "auth"> {
  return chat?.anonymous ? getBuyerClient() : supabase;
}

/** The store's shopper session, as it stands (never signs anyone in): what
 *  a page outside the storefront (an order) sends to be recognised as the
 *  shopper who bought it. */
export function buyerAuthClient(): Pick<SupabaseClient, "auth"> {
  return getBuyerClient();
}

/** The session checkout runs as, by the same rule as useStorefrontBuyer, so a
 *  buyer is one person from the storefront to payment: a real account buying
 *  from someone else's store is itself; everyone else -- signed out, or the
 *  seller buying from their own store to try it -- is the anonymous buyer
 *  (signed in on first use). That is what lets an offer accepted for the
 *  anonymous buyer be checked out at its price, and keeps the seller's own
 *  test orders off their account. Pass the result to authedFetch. */
export async function checkoutAuthClient(productId: string): Promise<Pick<SupabaseClient, "auth">> {
  const { data: app } = await supabase.auth.getSession();
  const user = app.session?.user;
  if (user && !user.is_anonymous) {
    const { data: product } = await supabase
      .from("products")
      .select("store_id")
      .eq("id", productId)
      .maybeSingle();
    const { data: store } = product
      ? await supabase.from("stores").select("owner_id").eq("id", product.store_id).maybeSingle()
      : { data: null };
    if (!store || store.owner_id !== user.id) return supabase;
  }
  const client = getBuyerClient();
  const { data } = await client.auth.getSession();
  if (!data.session) await client.auth.signInAnonymously();
  return client;
}

// ---------------------------------------------------------------------------
// Buyer sign-in. A store's shopper can sign in with Google, Apple, or a code
// sent to their email, on the buyer client only -- never the app's (seller) session, so a
// shopper can't land in seller onboarding. Signing in carries what they did as
// the anonymous buyer (orders, offers, addresses, enquiry chats) over to the
// account (api.buyer.claim.ts), and the same email on another phone brings it
// all back. Each store's website is its own origin, so it's per site.

/** The signed-in buyer's email, or null for the anonymous buyer / nobody. */
export function useBuyerAccount(): string | null {
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    const client = getBuyerClient();
    const read = (user: { email?: string | null; is_anonymous?: boolean } | null | undefined) =>
      setEmail(user && !user.is_anonymous ? (user.email ?? null) : null);
    void client.auth.getSession().then(({ data }) => read(data.session?.user));
    const { data } = client.auth.onAuthStateChange((_event, session) => read(session?.user));
    return () => data.subscription.unsubscribe();
  }, []);
  return email;
}

/** Step 1: email the buyer a sign-in code. */
export async function sendBuyerCode(email: string): Promise<void> {
  const { error } = await getBuyerClient().auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true },
  });
  if (error) throw new Error(error.message);
}

/** Step 2: check the code and sign in, then move the anonymous buyer's
 *  things onto the account. The claim is best effort: the sign-in stands
 *  even if it fails. */
export async function verifyBuyerCode(email: string, code: string): Promise<void> {
  const client = getBuyerClient();
  const { data: before } = await client.auth.getSession();
  const anonToken = before.session?.user.is_anonymous ? before.session.access_token : null;

  const { data, error } = await client.auth.verifyOtp({ email, token: code, type: "email" });
  if (error || !data.session) throw new Error(error?.message ?? "That code didn't work.");

  await claimAnonBuyer(anonToken, data.session.access_token);
  window.dispatchEvent(new Event(BUYER_CHANGED));
}

/** Moves the anonymous buyer's things onto the account just signed in to.
 *  Best effort: the sign-in stands even if it fails. */
async function claimAnonBuyer(anonToken: string | null, accessToken: string): Promise<void> {
  if (!anonToken) return;
  try {
    await fetch("/api/buyer/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ anonToken }),
    });
  } catch {
    // Their new orders and offers are on the account either way.
  }
}

// ---------------------------------------------------------------------------
// Google and Apple. Both leave the page and come back to it through
// oakmonte.store/auth/callback (see oauth-shared.ts for why), so what the
// return needs -- the anonymous buyer's token for the claim, Google's nonce --
// waits in this store's own storage until the page loads again.

const BUYER_OAUTH_KEY = "oakmonte-buyer-oauth";
/** A pending sign-in older than this is abandoned (they backed out of it). */
const OAUTH_PENDING_MS = 15 * 60_000;

type PendingOAuth = {
  provider: "google" | "apple";
  anonToken: string | null;
  nonce?: string;
  state?: string;
  at: number;
};

async function anonTokenNow(client: SupabaseClient): Promise<string | null> {
  const { data } = await client.auth.getSession();
  if (!data.session?.user.is_anonymous) return null;
  // Fresh, so it outlives a slow trip through Google or Apple and the claim
  // after it can still prove who the anonymous buyer was.
  const { data: fresh } = await client.auth.refreshSession();
  return fresh.session?.user.is_anonymous ? fresh.session.access_token : data.session.access_token;
}

/** The page to come back to, without anything a sign-in return adds. */
function returnHere(): string {
  const url = new URL(window.location.href);
  url.hash = "";
  for (const key of ["code", "error", "error_code", "error_description"]) {
    url.searchParams.delete(key);
  }
  return url.toString();
}

export async function signInBuyerWithGoogle(): Promise<void> {
  const client = getBuyerClient();
  const nonce = randomToken();
  const state = `${BUYER_STATE_PREFIX}${encodeBuyerReturn(returnHere())}.${randomToken().slice(0, 16)}`;
  const pending: PendingOAuth = {
    provider: "google",
    anonToken: await anonTokenNow(client),
    nonce,
    state,
    at: Date.now(),
  };
  localStorage.setItem(BUYER_OAUTH_KEY, JSON.stringify(pending));
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: `${buyerRelayOrigin()}/auth/callback`,
    response_type: "id_token",
    scope: "openid email profile",
    // Google gets the hash; Supabase gets the raw nonce and checks the two.
    nonce: await sha256Hex(nonce),
    state,
    prompt: "select_account",
  });
  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

export async function signInBuyerWithApple(): Promise<void> {
  const client = getBuyerClient();
  const pending: PendingOAuth = {
    provider: "apple",
    anonToken: await anonTokenNow(client),
    at: Date.now(),
  };
  localStorage.setItem(BUYER_OAUTH_KEY, JSON.stringify(pending));
  rememberBuyerReturn(returnHere());
  const back = encodeURIComponent(encodeBuyerReturn(returnHere()));
  const { error } = await client.auth.signInWithOAuth({
    provider: "apple",
    options: { redirectTo: `${buyerRelayOrigin()}/auth/callback?${BUYER_RETURN_PARAM}=${back}` },
  });
  if (error) {
    localStorage.removeItem(BUYER_OAUTH_KEY);
    throw new Error("Couldn't start Apple sign-in. Try again.");
  }
}

function readPending(): PendingOAuth | null {
  try {
    const raw = localStorage.getItem(BUYER_OAUTH_KEY);
    return raw ? (JSON.parse(raw) as PendingOAuth) : null;
  } catch {
    return null;
  }
}

function failOAuth(message: string) {
  toast.error(`${message} Try again, or use your email.`);
}

/** The store page's half of signInBuyerWith*: on the load that comes back
 *  from Google or Apple, sign the buyer in and carry their things over. */
async function finishBuyerOAuth(client: SupabaseClient): Promise<void> {
  const pending = readPending();
  if (!pending) return;
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const returned =
    pending.provider === "google"
      ? hash.has("id_token") || hash.has("error")
      : url.searchParams.has("code") || url.searchParams.has("error");
  if (!returned) {
    if (Date.now() - pending.at > OAUTH_PENDING_MS) localStorage.removeItem(BUYER_OAUTH_KEY);
    return;
  }
  localStorage.removeItem(BUYER_OAUTH_KEY);

  let session: { access_token: string; user: { is_anonymous?: boolean } } | null = null;
  if (pending.provider === "google") {
    // Off the URL before anything else, so the token never sits in history.
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
    const token = hash.get("id_token");
    if (!token || hash.get("state") !== pending.state || !pending.nonce) {
      if (hash.get("error") !== "access_denied") failOAuth("Google sign-in didn't complete.");
      return;
    }
    const { data, error } = await client.auth.signInWithIdToken({
      provider: "google",
      token,
      nonce: pending.nonce,
    });
    if (error || !data.session) return failOAuth("Google sign-in didn't complete.");
    session = data.session;
  } else {
    // supabase-js swaps Apple's ?code for a session as the client starts
    // (PKCE, detectSessionInUrl); getSession waits for that.
    const denied = url.searchParams.get("error") === "access_denied";
    const { data } = await client.auth.getSession();
    const clean = new URL(returnHere());
    window.history.replaceState(window.history.state, "", clean.pathname + clean.search);
    if (!data.session || data.session.user.is_anonymous) {
      if (!denied) failOAuth("Apple sign-in didn't complete.");
      return;
    }
    session = data.session;
  }
  await claimAnonBuyer(pending.anonToken, session.access_token);
  window.dispatchEvent(new Event(BUYER_CHANGED));
}

/** Signs the buyer out; the next storefront visit starts a fresh anonymous
 *  buyer. */
export async function signOutBuyer(): Promise<void> {
  await getBuyerClient().auth.signOut({ scope: "local" });
}

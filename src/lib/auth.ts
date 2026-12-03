import type { User } from "@supabase/supabase-js";
import { forgetRemembered } from "@/lib/remembered";
import { clearSavedPages } from "@/lib/offline-app";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { isStandalone } from "@/lib/standalone";
import { isIOS } from "@/lib/platform";
import { isNativeApp } from "@/lib/native/platform";
import { APP_RETURN_PARAM, APP_STATE_PREFIX, openSignInBrowser } from "@/lib/native/oauth";
import { isPasswordResetPending, readIntent, setIntent, type Intent } from "@/lib/onboarding-state";

function callbackUrl() {
  return `${window.location.origin}/auth/callback`;
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

// Legacy client-side guess — kept only in case something still imports it,
// but nothing in the app should call this anymore. Navigation always goes
// through resolvePostAuthRedirect, and display purposes should use
// getDisplayNameFromUser instead.
export function getProfileUsernameFromUser(
  user: { email?: string | null; user_metadata?: Record<string, unknown> } | null,
) {
  if (!user) return null;
  const candidates = [user.user_metadata?.full_name, user.user_metadata?.name, user.email];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      const slug = slugify(candidate);
      if (slug) return slug;
    }
  }
  const fallback = user.email?.split("@")[0];
  return fallback ? slugify(fallback) : "account";
}

// For display purposes only (e.g. seeding profiles.display_name at signup).
// Not slugified, not used for routing. Returns null if the auth provider
// didn't give us a real name — caller decides the fallback (should be the
// chosen username, not an email-derived string).
export function getDisplayNameFromUser(
  user: { user_metadata?: Record<string, unknown> } | null,
): string | null {
  if (!user) return null;
  const candidates = [user.user_metadata?.full_name, user.user_metadata?.name];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return null;
}

export type PostAuthRedirect =
  | { to: "/store" }
  | { to: "/profile/$username"; params: { username: string } }
  | { to: "/choose-username" }
  | { to: "/seller-type" }
  | { to: "/where-did-you-hear-about-us" }
  | { to: "/name-your-store" }
  | { to: "/find-your-fit" }
  | { to: "/whats-your-style" }
  | { to: "/switching-roles" }
  | { to: "/create-password" }
  | { to: "/no-account" };

/** Where this user's own profile lives, or the home page if they somehow have
 *  no profile row yet. Used to end every onboarding flow in the same place. */
export async function ownProfileRedirect(userId: string): Promise<{ to: "/store" } | { to: "/" }> {
  const { data, error } = await supabase
    .from("profiles")
    .select("personal_username")
    .eq("id", userId)
    .maybeSingle();

  if (error) console.error("ownProfileRedirect: failed to read profile", error);

  // Sellers-only: the app opens on the store dashboard (the Home tab), not a
  // profile.
  return data?.personal_username ? ({ to: "/store" } as const) : ({ to: "/" } as const);
}

// Each role's identity table — a row's existence is that role's durable
// "onboarding for this role is done" signal (see the creators/curators
// migration and stores' pre-existing use below).
const ROLE_TABLE: Record<Intent, "creators" | "curators" | "stores"> = {
  seller: "stores",
  creator: "creators",
  curator: "curators",
};

/** Every role this account actually holds, independent of
 *  `profiles.account_type`. account_type is written once, at profile
 *  creation, and records only the *first* role someone picked — it's never
 *  updated when they pick up a second one (see resolvePostAuthRedirect's
 *  cross-role branch below), so it answers "what did they sign up as," not
 *  "what are they now." Anything that needs the latter — "does this account
 *  also sell," a multi-role badge, access gating — should call this instead
 *  of trusting account_type alone. */
export async function getUserRoles(userId: string): Promise<Intent[]> {
  const [storesRes, creatorsRes, curatorsRes] = await Promise.all([
    supabase.from("stores").select("id", { count: "exact", head: true }).eq("owner_id", userId),
    supabase.from("creators").select("id", { count: "exact", head: true }).eq("owner_id", userId),
    supabase.from("curators").select("id", { count: "exact", head: true }).eq("owner_id", userId),
  ]);

  const roles: Intent[] = [];
  if (!storesRes.error && storesRes.count) roles.push("seller");
  if (!creatorsRes.error && creatorsRes.count) roles.push("creator");
  if (!curatorsRes.error && curatorsRes.count) roles.push("curator");
  return roles;
}

// Single source of truth for "where should this user land after auth."
//
// It resumes an unfinished flow rather than dropping a half-onboarded user on
// their profile page: before, any user with a username was sent straight to
// /profile, so anyone who abandoned the flow after choosing a username could
// never reach the remaining steps again.
export async function resolvePostAuthRedirect(
  userId: string,
  /** The intent of the page the user is standing on, when it knows. Passed
   *  explicitly because storage can silently fail (Safari private browsing),
   *  and a null read there used to bounce the user to /no-account forever. */
  intentHint?: Intent | null,
): Promise<PostAuthRedirect> {
  // Central password gate: checking it only inside AuthPanel.finish meant one
  // browser Back press skipped it and left the account without a password.
  // Central password gate. isPasswordResetPending covers the forgot-password
  // route, where the account already has a password so needsPassword is false
  // but the user has just been promised the chance to set a new one.
  //
  // The three lookups run together, not one after another: this sits between
  // an OAuth return and the first screen, and on a phone network each round
  // trip is a few hundred ms. The store count is only read on the seller path,
  // but it's one cheap head request -- cheaper than a fourth sequential wait.
  const [{ data: userData }, { data: profile, error }, storeCheck] = await Promise.all([
    supabase.auth.getUser(),
    supabase
      .from("profiles")
      .select("personal_username, account_type, referral_source")
      .eq("id", userId)
      .maybeSingle(),
    supabase.from("stores").select("id", { count: "exact", head: true }).eq("owner_id", userId),
  ]);
  if (needsPassword(userData.user) || isPasswordResetPending()) {
    return { to: "/create-password" } as const;
  }

  if (error) {
    console.error("resolvePostAuthRedirect: failed to check profile", error);
  }

  // Resolved once, here, and used for both checks below. Previously each used
  // `intentHint` directly, which is only ever passed by AuthPanel's own
  // sign-in/sign-up handlers — the Google OAuth round-trip and the
  // create-password flow both call this with no hint at all, relying
  // entirely on storage. That meant a seller who clicked "Become a Creator"
  // and signed in with Google skipped the cross-role branch below entirely
  // (intentHint was undefined) and fell through to `intent = account_type`,
  // silently continuing the *seller* flow instead of picking up the creator
  // role they'd just asked for — the acknowledgment page never fired and the
  // creator intent was dropped. Falling back to storage here, once, fixes it
  // for every caller instead of requiring each call site to remember to pass
  // a hint.
  // Sellers-only: whatever brought them here, they're setting up a store
  // (no creators or curators for now), so nobody is asked to choose a role.
  void intentHint;
  void readIntent;
  const hint: Intent = "seller";

  if (!profile?.personal_username) {
    // No profile yet. If they came through one of the three entry points we
    // know what they want; otherwise ask.
    return hint ? ({ to: "/choose-username" } as const) : ({ to: "/no-account" } as const);
  }

  // A returning user picking up a role they don't already have (e.g. an
  // existing seller clicking "Become a Creator", or a creator clicking "Set
  // Up A Store") gets a beat to acknowledge that before the one remaining
  // step in that role's onboarding — everything else (username, referral
  // source) is already answered. Gated on the *target* role's own identity
  // row being absent, not on account_type alone, so re-clicking a role
  // you've already finished just goes straight to your profile like it
  // always has.
  if (hint && profile.account_type && profile.account_type !== hint) {
    const table = ROLE_TABLE[hint];
    const { count, error: roleError } = await supabase
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("owner_id", userId);
    if (roleError) console.error("resolvePostAuthRedirect: failed to check role", roleError);
    if (!roleError && !count) {
      // The acknowledgment page and find-your-fit both read intent back out
      // of storage rather than off a route param.
      setIntent(hint);
      return { to: "/switching-roles" } as const;
    }
  }

  // Which flow's remaining steps to check below — not "what roles does this
  // account hold" (see getUserRoles for that). account_type only ever records
  // the first role picked at signup; fall back to the resolved hint only for
  // profiles created before account_type existed.
  const intent = (profile.account_type as Intent | null) ?? hint ?? "seller";

  if (!profile.referral_source) {
    return intent === "seller"
      ? ({ to: "/seller-type" } as const)
      : ({ to: "/where-did-you-hear-about-us" } as const);
  }

  if (intent === "seller") {
    const { count, error: storeError } = storeCheck;

    if (storeError) console.error("resolvePostAuthRedirect: failed to check store", storeError);
    if (!storeError && !count) return { to: "/name-your-store" } as const;
  }

  // Creator/curator onboarding's two differentiating steps (see FLOWS in
  // onboarding-flow.ts). creators/curators are pure role-membership markers —
  // the actual body/style data lives in fit_profiles, shared across both
  // roles, so someone who's already done this as (say) a creator never has to
  // answer the same questions again as a curator; picking up the second role
  // just records membership and reuses what's there.
  if (intent === "creator" || intent === "curator") {
    // Not ROLE_TABLE[intent]: that Record's value type is the union across
    // all three roles (including stores), so indexing it here wouldn't
    // narrow to a specific table.
    const table = intent === "curator" ? "curators" : "creators";
    const [{ count: roleCount, error: roleError }, { data: fitProfile, error: fitProfileError }] =
      await Promise.all([
        supabase.from(table).select("id", { count: "exact", head: true }).eq("owner_id", userId),
        supabase.from("fit_profiles").select("styles").eq("owner_id", userId).maybeSingle(),
      ]);
    if (roleError) console.error("resolvePostAuthRedirect: failed to check role", roleError);
    if (fitProfileError) {
      console.error("resolvePostAuthRedirect: failed to check fit profile", fitProfileError);
    }

    // No membership row yet — a creators/curators row is only ever written
    // when find-your-fit is submitted or skipped, so its absence means that
    // step was abandoned, not "nothing left to ask." Without this, closing
    // the tab on /find-your-fit was treated as fully onboarded on the next
    // sign-in.
    if (!roleError && !roleCount) {
      if (fitProfile) {
        // Fit data already exists from the other role — just record
        // membership here instead of asking find-your-fit/whats-your-style
        // again for a body that hasn't changed.
        const { error: insertError } = await supabase.from(table).insert({ owner_id: userId });
        if (insertError)
          console.error("resolvePostAuthRedirect: failed to record role", insertError);
      } else {
        return { to: "/find-your-fit" } as const;
      }
    } else if (
      !roleError &&
      roleCount &&
      !fitProfileError &&
      (!fitProfile || fitProfile.styles === null)
    ) {
      // Membership exists but styles is still null — same absence-means-
      // abandoned reasoning, one step later: /whats-your-style always writes
      // styles (even as an empty array) on submit or skip.
      return { to: "/whats-your-style" } as const;
    }
  }

  // The passkey offer used to live here, and at /welcome. It now runs once,
  // from the seller checklist right after the payout step -- see
  // needsPasskeyForInstall. Putting it back in the auth path would re-ask at
  // the worst moment: between signing up and finally seeing the app, where it
  // reads as a nag and gets skipped on reflex.
  // Sellers-only: land on the store dashboard (the Home tab), not a profile.
  return { to: "/store" } as const;
}

/** True when this account signs in by email and has no password set yet, so it
 *  would otherwise need a fresh emailed code on every single login. Google-only
 *  accounts never need one. */
export function needsPassword(user: User | null): boolean {
  if (!user) return false;
  if (user.user_metadata?.has_password === true) return false;
  const providers = (user.app_metadata?.providers as string[] | undefined) ?? [
    user.app_metadata?.provider,
  ];
  return providers.filter(Boolean).includes("email");
}

/** Google OAuth.
 *
 *  In a browser tab this is the ordinary redirect and it works.
 *
 *  The INSTALLED app is the hard case, and the history matters because each
 *  approach fails in a way that looks like the other one's bug.
 *
 *  This used to hand the sign-in to the real browser with `window.open`, to
 *  dodge iOS presenting a cross-origin navigation as a modal browser sheet —
 *  Google treats that sheet as an embedded webview, so there is no password
 *  box, and a passkey account is offered a QR code the sheet cannot complete.
 *
 *  That dodge was worse. Confirmed in production 2026-09-16: PKCE keeps its
 *  code verifier in the storage of whichever client STARTED the exchange. The
 *  installed app has its own storage jar, so Safari finished the round trip
 *  holding a code nobody could exchange while the app never saw it — users
 *  signed in on the website and still signed out in the app.
 *
 *  So the round trip now stays inside the app: one client starts and finishes
 *  it, one jar holds the verifier, and the callback lands where the session is
 *  needed. `skipBrowserRedirect` gives us the URL rather than navigating to
 *  it, and we navigate ourselves — which is the seam the fallback needs.
 *
 *  iOS pops a sheet anyway, and routing the first hop through a same-origin
 *  redirect did NOT avoid it — tested on device 2026-09-16, out-of-scope is
 *  out-of-scope whether you arrive by navigation or redirect. Don't rebuild
 *  that shim.
 *
 *  The sheet does share the app's jar, so sign-in completes and the session
 *  lands here. What the sheet cannot do is reach the platform authenticator,
 *  so a passkey-first Google account is offered a QR code and nothing usable.
 *  That is Apple's boundary, not ours. The answer is a passkey on our own
 *  origin, where WebAuthn works — see registerPasskey/signInWithPasskey. */
/*
 *  Google returns to OUR /auth/callback, not to Supabase's server, so its
 *  account picker says "to continue to oakmonte.store" instead of naming the
 *  Supabase project. The callback hands Google's ID token to Supabase
 *  (signInWithIdToken); the account is the same one the old redirect made.
 *  Every origin it runs on needs `<origin>/auth/callback` listed under the
 *  OAuth client's Authorized redirect URIs in Google Cloud, or Google answers
 *  redirect_uri_mismatch.
 *
 *  Still a same-tab navigation, so everything above about the installed app
 *  holds. The nonce and state go in localStorage, not sessionStorage, for the
 *  same reason PKCE's verifier does: the iOS sheet shares the jar, not the tab.
 *
 *  The token comes back in the URL fragment. It is bound to a nonce only this
 *  browser holds, so it is no use to anyone reading it off history, and the
 *  callback strips it from the URL before doing anything else. */
// Public: it is in every Google sign-in URL. Same client Supabase's Google
// provider is configured with, which is what lets Supabase accept its tokens.
const GOOGLE_CLIENT_ID = "636975265244-5up1etkvuba1bum6a8k9a3ih2h0iereb.apps.googleusercontent.com";
const GOOGLE_PENDING_KEY = "oak-google-pending";

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/*
 *  The Android/iOS app is a WebView, and Google refuses sign-in inside one
 *  (403 disallowed_useragent). There the same URL opens in the phone's real
 *  browser instead, and comes back to the app by App Link or a bounce from
 *  /auth/callback -- see src/lib/native/oauth.ts. The `app.` prefix on state
 *  is how the callback recognises that return. The pending nonce still lives
 *  in the app's own storage, so the app is where the token gets exchanged.
 *
 *  In the app this resolves once the browser is closed, signed in or not; the
 *  caller's spinner should stop then.
 */
export async function signInWithGoogle(): Promise<{ error: Error | null }> {
  try {
    const native = isNativeApp();
    const nonce = randomToken();
    const state = (native ? APP_STATE_PREFIX : "") + randomToken();
    localStorage.setItem(GOOGLE_PENDING_KEY, JSON.stringify({ nonce, state }));
    const params = new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      redirect_uri: callbackUrl(),
      response_type: "id_token",
      scope: "openid email profile",
      // Google gets the hash; Supabase gets the raw nonce and checks the two.
      nonce: await sha256Hex(nonce),
      state,
      prompt: "select_account",
    });
    const url = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
    if (native) {
      await openSignInBrowser(url);
      return { error: null };
    }
    // Same tab, same storage jar. Not window.open -- see above.
    window.location.assign(url);
    return { error: null };
  } catch {
    return { error: new Error("Couldn't start Google sign-in. Please try again.") };
  }
}

/** /auth/callback's half of signInWithGoogle. Returns null when the URL isn't
 *  a Google return at all, so the callback carries on as before (Apple, email
 *  links). */
export async function finishGoogleSignIn(): Promise<{ error: string | null } | null> {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const token = hash.get("id_token");
  const googleError = hash.get("error");
  if (!token && !googleError) return null;
  // Off the URL before anything else, so the token never sits in history.
  window.history.replaceState(null, "", window.location.pathname);

  let pending: { nonce?: string; state?: string } = {};
  try {
    pending = JSON.parse(localStorage.getItem(GOOGLE_PENDING_KEY) ?? "{}");
    localStorage.removeItem(GOOGLE_PENDING_KEY);
  } catch {
    // Storage blocked: the state check below fails and says so.
  }

  if (googleError) {
    return {
      error:
        googleError === "access_denied"
          ? "Google sign-in was cancelled."
          : "Google sign-in didn't complete. Please try again.",
    };
  }
  if (!pending.nonce || !pending.state || hash.get("state") !== pending.state) {
    return { error: "That sign-in link expired. Please try again." };
  }
  const { error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: token!,
    nonce: pending.nonce,
  });
  return { error: error ? "Could not complete sign-in. Please try again." : null };
}

/** Apple sign-in ships dark until the Apple Developer Program account exists
 *  and the provider is switched on in Supabase. Flip this to true then --
 *  nothing else needs changing.
 *
 *  Hidden rather than merely broken: with the provider disabled, Supabase
 *  answers signInWithOAuth with a raw "Unsupported provider" error, and a
 *  button that shows that to a seller is worse than no button. */
export const APPLE_SIGN_IN_ENABLED = true;

/** Sign in with Apple.
 *
 *  Deliberately the same shape as signInWithGoogle, standalone branch and all
 *  -- read that function's comment before touching this one, because the
 *  reasoning transfers exactly and was expensive to learn.
 *
 *  Apple is the reason needsPasskeyForInstall exists in the form it does: it
 *  is the one provider whose sheet re-authenticates against the device's own
 *  Apple ID with Face ID and no password, so those users survive installing
 *  the app to the home screen without a passkey.
 *
 *  One Apple-specific quirk, already handled elsewhere: the identity token
 *  carries NO full name. Apple sends a name exactly once, on first
 *  authorization, in a form POST rather than the token, so user_metadata is
 *  empty for these accounts on every subsequent sign-in. choose-username.tsx
 *  already falls back to the chosen username, so nothing downstream breaks --
 *  don't "fix" it by reaching for user_metadata.full_name here. */
export async function signInWithApple() {
  // The iOS app: Apple's own sheet with Face ID, no browser round trip, signed
  // in on return (src/lib/native/apple-sign-in.ts). The caller finishes like a
  // passkey sign-in when `userId` comes back. Builds without the plugin, and
  // Android, take the browser route below.
  if (isNativeApp()) {
    const native = await import("@/lib/native/apple-sign-in");
    if (native.canUseNativeAppleSignIn()) {
      const { userId, error } = await native.signInWithAppleNative();
      return { data: null, error, userId };
    }
  }

  // The Android/iOS app: Apple's pages open in the phone's browser like
  // Google's (signInWithGoogle), and Supabase sends the code back to
  // /auth/callback?app=1, which the app catches (src/lib/native/oauth.ts). The
  // PKCE verifier stays in the app's storage, where the exchange happens.
  if (isNativeApp()) {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "apple",
      options: {
        redirectTo: `${callbackUrl()}?${APP_RETURN_PARAM}=1`,
        skipBrowserRedirect: true,
      },
    });
    if (error) return { data, error };
    if (data?.url) {
      await openSignInBrowser(data.url);
    }
    return { data, error: null };
  }

  if (isStandalone()) {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "apple",
      options: { redirectTo: callbackUrl(), skipBrowserRedirect: true },
    });
    if (error) return { data, error };
    // Same tab, same storage jar. Not window.open -- see signInWithGoogle.
    if (data?.url) window.location.assign(data.url);
    return { data, error: null };
  }

  return supabase.auth.signInWithOAuth({
    provider: "apple",
    options: { redirectTo: callbackUrl() },
  });
}

/** Emails a 6-digit code. Deliberately no `emailRedirectTo`: the Supabase and
 *  Resend templates send `{{ .Token }}`, not a magic link, so there is no link
 *  for the user to click and no second tab for them to get stranded in. */
export async function sendEmailCode(email: string, { createUser = true } = {}) {
  return supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: createUser } });
}

/** Whether an account already exists for this email — an explicit, accepted
 *  enumeration trade-off (see the is_email_registered migration) made so
 *  AuthPanel can tell a seller/creator/curator signup screen "you already
 *  have an account, sign in instead" and tell /sign-in "no account with that
 *  email yet" instead of only ever a generic, deliberately-vague error. */
export async function checkEmailRegistered(email: string) {
  return supabase.rpc("is_email_registered", { check_email: email });
}

/** How an existing account signs in: `null` when the email has no account.
 *  `providers` are its OAuth sign-ins (google, apple), never "email". */
export type EmailSignInMethods = { hasPassword: boolean; providers: string[] } | null;

/** The email_sign_in_methods RPC (20261023120000), so AuthPanel only asks for
 *  a password when the account has one. Until that migration is applied --
 *  and if the call fails for any other reason -- it falls back to
 *  is_email_registered and assumes a password, which is the old behaviour. */
export async function checkEmailSignInMethods(
  email: string,
): Promise<{ data: EmailSignInMethods; error: unknown }> {
  // Cast: the RPC isn't in the generated types until they're regenerated
  // after the migration (types.ts is generated -- never hand-edited).
  const { data, error } = await supabase.rpc(
    "email_sign_in_methods" as never,
    {
      check_email: email,
    } as never,
  );
  if (!error) {
    const raw = data as { has_password?: boolean; providers?: string[] } | null;
    return {
      data: raw ? { hasPassword: raw.has_password === true, providers: raw.providers ?? [] } : null,
      error: null,
    };
  }
  const fallback = await checkEmailRegistered(email);
  if (fallback.error) return { data: null, error: fallback.error };
  return { data: fallback.data ? { hasPassword: true, providers: [] } : null, error: null };
}

export async function verifyEmailCode(email: string, token: string) {
  return supabase.auth.verifyOtp({ email, token, type: "email" });
}

export async function signInWithPassword(email: string, password: string) {
  return supabase.auth.signInWithPassword({ email, password });
}

/** Sets the password on the current session's user. The `has_password` flag is
 *  what `needsPassword` reads later — Supabase gives the client no other way to
 *  tell whether a password exists. */
export async function setAccountPassword(password: string) {
  return supabase.auth.updateUser({ password, data: { has_password: true } });
}

export async function signOut() {
  // The app's push registration names this account; drop it while the
  // session still exists to authorise that, so the next person to sign in on
  // this phone doesn't get the last one's order alerts. Never blocks sign-out.
  if (isNativeApp()) {
    await import("@/lib/native/push")
      .then(({ forgetPushDevice }) => forgetPushDevice())
      .catch((err) => console.error("signOut: couldn't drop push device", err));
  }
  clearSavedPages();
  forgetRemembered();
  return supabase.auth.signOut();
}

/** Whether this device can actually make a passkey.
 *
 *  Not decoration: Instagram's and Facebook's in-app browsers have no WebAuthn
 *  at all, and sellers reach a link like this one from Instagram constantly.
 *  iOS below 16 and older Android are the other misses. Offering a switch that
 *  cannot work is worse than not offering one, so every passkey surface is
 *  gated on this. */
export async function isPasskeySupported(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const available = window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable;
  if (typeof available !== "function") return false;
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** Whether to show the passkey step. Tracked in user_metadata rather than
 *  localStorage -- deliberately, and for the same reason passkeys are worth
 *  having at all: the installed app and the website keep separate storage
 *  jars, so a localStorage flag would re-ask the same person on the other
 *  side of that boundary. Metadata follows the account. */
export function needsPasskeyOffer(user: User | null): boolean {
  if (!user) return false;
  return user.user_metadata?.passkey_prompted !== true;
}

/** Whether a passkey would actually rescue this user, as opposed to merely
 *  being possible on their device.
 *
 *  The passkey exists to survive installing the app to the home screen. On iOS
 *  the installed app gets its own storage jar, so the session does not come
 *  with it and the user has to sign in again -- and a passkey lives in the
 *  platform keychain instead, scoped to the domain, so it crosses that
 *  boundary when a session cannot.
 *
 *  Two populations need nothing, and asking them adds a screen that buys them
 *  nothing:
 *
 *  - Android. An installed WebAPK shares the installing browser's jar, so
 *    nobody there is signed out in the first place.
 *  - Sign in with Apple on iOS. That flow re-authenticates against the device's
 *    own Apple ID with Face ID and no password, which is already the thing a
 *    passkey would give them.
 *
 *  Gate on this TOGETHER with needsPasskeyOffer (have we asked before) and
 *  isPasskeySupported (can the device do it at all) -- they answer three
 *  different questions. */
export function needsPasskeyForInstall(user: User | null): boolean {
  if (!user) return false;
  if (!isIOS()) return false;
  // Same shape as needsPassword: `providers` lists every linked identity,
  // `provider` is the single primary on older accounts.
  const providers = (user.app_metadata?.providers as string[] | undefined) ?? [
    user.app_metadata?.provider,
  ];
  return !providers.filter(Boolean).includes("apple");
}

/** Records that the step has been shown, whichever way it was answered.
 *
 *  Never throws and never reports failure, because no caller should be able to
 *  make navigation depend on it. A failed write means we ask again next time,
 *  which is a small annoyance; a step that cannot be left because a write
 *  failed is a locked door. */
export async function markPasskeyPrompted(): Promise<void> {
  try {
    const { error } = await supabase.auth.updateUser({ data: { passkey_prompted: true } });
    if (error) console.error("markPasskeyPrompted failed", error);
  } catch (err) {
    console.error("markPasskeyPrompted threw", err);
  }
}

/** Creates a passkey for the signed-in user. Requires an active session. */
export async function registerPasskey() {
  return supabase.auth.registerPasskey();
}

/** One tap, no email typed: a discoverable passkey identifies the account and
 *  authenticates it in the same gesture. */
export async function signInWithPasskey() {
  return supabase.auth.signInWithPasskey();
}

// ---- OAuth attempts that never came back --------------------------------
// Apple (and sometimes Google) can leave someone on its own pages, and they
// come back to the sign-in screen still signed out. One miss is noise; from
// the third, AuthPanel says so and points at email instead of letting them
// keep tapping the same button. sessionStorage: per tab, gone when it closes.

const OAUTH_PENDING_KEY = "oak-oauth-pending";
const OAUTH_FAILS_KEY = "oak-oauth-fails";

export function markOAuthStarted(provider: "apple" | "google") {
  try {
    sessionStorage.setItem(OAUTH_PENDING_KEY, provider);
  } catch {
    // Storage blocked: no counting, nothing else lost.
  }
}

/** Called when the sign-in screen mounts. A start with no sign-in since is a
 *  failed attempt. Returns the failures so far and the provider involved. */
export function takeOAuthFailure(): { fails: number; provider: string | null } {
  try {
    const provider = sessionStorage.getItem(OAUTH_PENDING_KEY);
    let fails = Number(sessionStorage.getItem(OAUTH_FAILS_KEY) ?? 0) || 0;
    if (provider) {
      fails += 1;
      sessionStorage.setItem(OAUTH_FAILS_KEY, String(fails));
      sessionStorage.removeItem(OAUTH_PENDING_KEY);
    }
    return { fails, provider };
  } catch {
    return { fails: 0, provider: null };
  }
}

export function clearOAuthAttempts() {
  try {
    sessionStorage.removeItem(OAUTH_PENDING_KEY);
    sessionStorage.removeItem(OAUTH_FAILS_KEY);
  } catch {
    // As above.
  }
}

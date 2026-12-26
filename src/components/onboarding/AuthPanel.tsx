import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import {
  APPLE_SIGN_IN_ENABLED,
  checkEmailSignInMethods,
  type EmailSignInMethods,
  clearOAuthAttempts,
  markOAuthStarted,
  takeOAuthFailure,
  resolvePostAuthRedirect,
  sendEmailCode,
  isPasskeySupported,
  signInWithApple,
  signInWithGoogle,
  signInWithPasskey,
  signInWithPassword,
  verifyEmailCode,
} from "@/lib/auth";
import {
  clearIntent,
  clearPasswordResetPending,
  setIntent,
  setPasswordResetPending,
  type Intent,
} from "@/lib/onboarding-state";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { isStandalone } from "@/lib/standalone";
import { isNativeApp, nativePlatform } from "@/lib/native/platform";
import { isIOS } from "@/lib/platform";
import { AppleIcon, GoogleIcon } from "@/components/auth-icons";
import { Spinner } from "@/components/spinner";
import { OpenInBrowserGate } from "@/components/onboarding/OpenInBrowserGate";
import { CodeInput } from "@/components/onboarding/CodeInput";
import { FormError, OnboardingChecking } from "@/components/onboarding/OnboardingShell";
import logoO from "@/assets/logo-o.png";

const RESEND_SECONDS = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Mode = "code" | "password";
type Busy = "google" | "apple" | "send" | "verify" | "password" | "passkey" | null;
type EmailStatus = "idle" | "checking" | "registered" | "unregistered";

type Props = {
  /** The flow this page starts. `null` on /sign-in, which is for people who
   *  already have an account and whose intent is recorded on their profile. */
  intent: Intent | null;
  title: string;
  subtitle: string;
  defaultMode?: Mode;
};

export function AuthPanel(props: Props) {
  return (
    <OpenInBrowserGate>
      <AuthPanelInner {...props} />
    </OpenInBrowserGate>
  );
}

function AuthPanelInner({ intent, title, subtitle, defaultMode = "code" }: Props) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [countdown, setCountdown] = useState(RESEND_SECONDS);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [emailStatus, setEmailStatus] = useState<EmailStatus>("idle");
  // How the registered account signs in, so it's only asked for a password it
  // actually has. null until the check below says "registered".
  const [signInMethods, setSignInMethods] = useState<EmailSignInMethods>(null);
  // Apple/Google round trips that came back without a sign-in, this tab.
  const [oauthFail, setOauthFail] = useState<{ fails: number; provider: string | null }>({
    fails: 0,
    provider: null,
  });

  // Someone who is already signed in used to be shown the sign-in form again,
  // most visibly when /no-account sent them back here to pick an intent.
  useEffect(() => {
    let cancelled = false;
    if (intent) setIntent(intent);
    supabase.auth.getSession().then(async ({ data }) => {
      if (cancelled) return;
      if (!data.session) {
        setOauthFail(takeOAuthFailure());
        setCheckingSession(false);
        return;
      }
      const redirect = await resolvePostAuthRedirect(data.session.user.id, intent);
      if (!cancelled) navigate({ ...redirect, replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [intent, navigate]);

  useEffect(() => {
    if (!sent || countdown <= 0) return;
    const t = setInterval(() => setCountdown((c) => (c > 0 ? c - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [sent, countdown]);

  // Debounced live check, same shape as choose-username's availability check —
  // a hint only, and only worth running before a code/password has actually
  // been sent/submitted. Powers the "you already have an account, sign in
  // instead" banner on the onboarding pages and the "no account with that
  // email yet" banner on /sign-in — an explicit, accepted enumeration
  // trade-off (see the is_email_registered / email_sign_in_methods migrations
  // and checkEmailSignInMethods).
  useEffect(() => {
    const trimmed = email.trim();
    if (sent || !EMAIL_RE.test(trimmed)) {
      setEmailStatus("idle");
      return;
    }
    let cancelled = false;
    setEmailStatus("checking");
    const t = setTimeout(async () => {
      const { data, error: rpcError } = await checkEmailSignInMethods(trimmed);
      if (cancelled) return;
      if (rpcError) {
        console.error("AuthPanel: email registration check failed", rpcError);
        setEmailStatus("idle");
        return;
      }
      setSignInMethods(data);
      setEmailStatus(data ? "registered" : "unregistered");
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [email, sent]);

  // In the installed app, Google is the weaker option and leads with a trap:
  // iOS renders its sign-in in a sheet that cannot reach the platform
  // authenticator, so anyone whose Google account is passkey-first gets a QR
  // code and no way through (see signInWithGoogle). The email code always
  // works there. So the installed app puts email first and demotes Google
  // below it, rather than labelling the button with which app you are in --
  // nobody reads that, and the order itself is the instruction.
  //
  // Set from an effect, not a lazy initial value: isStandalone() reads
  // `window`, so seeding state with it would render differently on the server
  // than on the client's first pass and trip hydration.
  //
  // The Android app is the exception: there Google runs in a Chrome Custom
  // Tab (src/lib/native/oauth.ts), the real browser with the phone's Google
  // accounts and passkeys, so it keeps its place at the top.
  const [emailFirst, setEmailFirst] = useState(false);
  useEffect(() => {
    setEmailFirst(isStandalone() && nativePlatform() !== "android");
  }, []);

  // Apple leads on iPhone, Google everywhere else. On iOS Apple is genuinely
  // the better option -- one Face ID tap, and the only provider that survives
  // installing the app -- while on Android it is a button most people can't
  // use. Effect, not a lazy initialiser: isIOS() reads `navigator`, same
  // hydration trap as emailFirst above.
  const [appleFirst, setAppleFirst] = useState(false);
  useEffect(() => {
    setAppleFirst(isIOS());
  }, []);

  // Only offered to returning users (/sign-in, intent === null): a passkey has
  // to be created before it can be used, so on a signup page the button would
  // only ever open a sheet saying there is nothing to sign in with.
  const [passkeyReady, setPasskeyReady] = useState(false);
  useEffect(() => {
    if (intent !== null) return;
    void isPasskeySupported().then(setPasskeyReady);
  }, [intent]);

  const finish = async (userId: string) => {
    clearOAuthAttempts();
    const redirect = await resolvePostAuthRedirect(userId, intent);
    navigate({ ...redirect, replace: true });
  };

  const handleGoogle = async () => {
    // Signing in another way means the password wasn't forgotten after all:
    // without this, the next sign-in on this browser lands on "Set a new
    // password" (resolvePostAuthRedirect).
    clearPasswordResetPending();
    // /sign-in passes intent=null: this is a returning-user attempt, so any
    // intent left over from an abandoned flow on this browser must not leak
    // into the OAuth round-trip (auth.callback.tsx has no way to pass a hint
    // and falls back to reading storage — see clearIntent's doc comment).
    if (intent) setIntent(intent);
    else clearIntent();
    setError(null);
    setBusy("google");
    markOAuthStarted("google");
    const { error: oauthError } = await signInWithGoogle();
    if (oauthError) {
      setError(oauthError.message);
      setBusy(null);
    } else if (isNativeApp()) {
      // The app signs in through the phone's browser and this page never
      // leaves; that browser has closed now. If it signed in, the callback is
      // already taking over; if it was cancelled, the button must work again.
      setBusy(null);
    }
  };

  const handleApple = async () => {
    clearPasswordResetPending();
    // Same intent handling as Google -- see the comment there.
    if (intent) setIntent(intent);
    else clearIntent();
    setError(null);
    setBusy("apple");
    markOAuthStarted("apple");
    const result = await signInWithApple();
    if (result.error) {
      setError(result.error.message);
      setBusy(null);
      return;
    }
    // The iOS app's native sheet signs in on the spot (no redirect): finish
    // here. A cancelled sheet comes back with neither a user nor an error.
    if ("userId" in result) {
      if (result.userId) await finish(result.userId);
      else setBusy(null);
    } else if (isNativeApp()) {
      // Same as Google: the browser has closed, signed in or not.
      setBusy(null);
    }
  };

  // Shown under the passkey button itself, not the email form: on /sign-in
  // the email form now sits below, and a failure message down there read as
  // a complaint about the email fields.
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const handlePasskey = async () => {
    setError(null);
    setPasskeyError(null);
    setBusy("passkey");
    try {
      const { data, error: passkeyError } = await signInWithPasskey();
      if (passkeyError || !data?.session) {
        // Covers a cancelled sheet and "no passkey on this device" alike --
        // neither is worth a scary message, and both leave the email form
        // sitting right there.
        setPasskeyError("No passkey found on this device. Use your email instead.");
        setBusy(null);
        return;
      }
      await finish(data.session.user.id);
    } catch {
      setPasskeyError("That didn't work. Use your email instead.");
      setBusy(null);
    }
  };

  const googleButton = (
    <button
      type="button"
      onClick={handleGoogle}
      disabled={busy === "google"}
      className="w-full flex items-center justify-center gap-3 bg-[#0A0A0A] text-white rounded-full py-3.5 text-sm font-medium hover:bg-[#0A0A0A]/85 hover:scale-[1.01] transition-all duration-300 disabled:opacity-60"
    >
      {busy === "google" ? (
        <Spinner />
      ) : (
        <>
          <GoogleIcon />
          Continue with Google
        </>
      )}
    </button>
  );

  // "Continue with Apple" and the official mark are both required by Apple's
  // Human Interface Guidelines -- the wording is not free text and the glyph
  // may not be substituted. Matches the Google button's shape on purpose so
  // the two read as siblings.
  const appleButton = (
    <button
      type="button"
      onClick={handleApple}
      disabled={busy === "apple"}
      className="w-full flex items-center justify-center gap-3 bg-[#0A0A0A] text-white rounded-full py-3.5 text-sm font-medium hover:bg-[#0A0A0A]/85 hover:scale-[1.01] transition-all duration-300 disabled:opacity-60"
    >
      {busy === "apple" ? (
        <Spinner />
      ) : (
        <>
          <AppleIcon />
          Continue with Apple
        </>
      )}
    </button>
  );

  // Unknown (check pending or failed) reads as "has a password": the old
  // banner, never a wrong "you have no password".
  const hasPassword = signInMethods?.hasPassword ?? true;
  const oauthNames = (signInMethods?.providers ?? [])
    .map((p) => (p === "google" ? "Google" : p === "apple" ? "Apple" : null))
    .filter((p) => p !== null);
  const noPasswordHint = (
    <>
      {oauthNames.length > 0
        ? `You signed up with ${oauthNames.join(" and ")}, so there's no password yet. Continue with ${oauthNames[0]} above, or`
        : "This account doesn't have a password yet."}{" "}
      {mode === "password" ? (
        <button
          type="button"
          onClick={() => {
            setMode("code");
            setError(null);
          }}
          className="font-medium text-[#2151F5] underline underline-offset-2"
        >
          {oauthNames.length > 0 ? "email yourself a code" : "Email yourself a code"}
        </button>
      ) : oauthNames.length > 0 ? (
        "email yourself a code below"
      ) : (
        "Email yourself a code below"
      )}{" "}
      and you&apos;ll set one after.
    </>
  );

  const providerButtons = APPLE_SIGN_IN_ENABLED ? (
    <div className="flex flex-col gap-3">
      {appleFirst ? (
        <>
          {appleButton}
          {googleButton}
        </>
      ) : (
        <>
          {googleButton}
          {appleButton}
        </>
      )}
    </div>
  ) : (
    googleButton
  );

  // Named after the gesture rather than the technology, because "passkey"
  // means nothing to a seller. The platform check is the best available and
  // still approximate: iOS tells us it is an iPhone but not whether that
  // iPhone has Face ID or Touch ID, so the handful still on Touch ID models
  // read "Face ID" and get asked for a finger. Android gets both named -- it
  // has no single brand for this, face unlock is common and is frequently the
  // default where both are enrolled, so picking one would be wrong for a lot
  // of people.
  const passkeyLabel = () => {
    if (typeof navigator === "undefined") return "a passkey";
    if (isIOS()) return "Face ID";
    if (/Android/.test(navigator.userAgent)) return "face or fingerprint";
    return "a passkey";
  };

  // Its own const, not inline JSX, because it now has two call sites: the
  // ordinary spot below passkeyReady, and directly under Apple's button on
  // iPhone (see appleAbovePasskey below) -- Face ID reads as a continuation
  // of "Continue with Apple" there, not a separate, competing option.
  const passkeyButton = (
    <button
      type="button"
      onClick={handlePasskey}
      disabled={busy === "passkey"}
      className="w-full flex items-center justify-center gap-3 border border-[#0A0A0A]/15 rounded-full py-3.5 text-sm font-medium hover:border-[#0A0A0A]/40 hover:scale-[1.01] transition-all duration-300 disabled:opacity-60"
    >
      {busy === "passkey" ? <Spinner /> : `Sign in with ${passkeyLabel()}`}
    </button>
  );

  // On iPhone, in the ordinary (non-installed) webapp, Apple leads and Face
  // ID is the very next thing under it -- no divider, because Face ID here
  // *is* how "Continue with Apple" completes on a device that already has an
  // Apple ID signed in, not a competing method. emailFirst (the installed
  // app) keeps its own existing order untouched; this is specifically about
  // the browser sign-in page.
  const appleAbovePasskey = passkeyReady && appleFirst && !emailFirst;

  // /sign-in (returning users) has one fixed order everywhere, the installed
  // app included: Apple and Google first, then Face ID / fingerprint, then
  // email and password with forgot-password and create-account under it.
  // The signup pages keep the platform-dependent order above.
  const signInOrder = intent === null;

  const dividerWith = (label: string) => (
    <div className="flex items-center gap-4 my-8">
      <div className="flex-1 h-px bg-[#0A0A0A]/35" />
      <span className="text-[11px] uppercase tracking-widest text-[#0A0A0A]/50">{label}</span>
      <div className="flex-1 h-px bg-[#0A0A0A]/35" />
    </div>
  );

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    if (intent) setIntent(intent);
    else clearIntent();
    setError(null);
    setNotice(null);

    // /sign-in already told them, via the banner above, that this address has
    // no account — sending would just fail silently server-side (Supabase
    // refuses an OTP with shouldCreateUser:false for an unregistered address)
    // and this used to paper over that by showing "Check your email" anyway,
    // a dead end with no code ever arriving. Now that account existence is
    // deliberately revealed up front (see checkEmailRegistered / the
    // is_email_registered migration), there's no reason left to fake a send.
    if (intent === null && emailStatus === "unregistered") {
      setError("We couldn't find an account with that email — create one instead, above.");
      return;
    }

    setBusy("send");
    const { error: sendError } = await sendEmailCode(email.trim(), { createUser: intent !== null });
    setBusy(null);
    if (sendError) {
      // Fallback only, for the rare case the check above hasn't resolved yet
      // or failed silently — the debounced emailStatus check is what actually
      // decides this now, not this catch. Stays vague rather than surfacing
      // Supabase's raw error, so a slow/failed check doesn't itself become an
      // enumeration oracle.
      if (intent === null) {
        setSent(true);
        setCountdown(RESEND_SECONDS);
        return;
      }
      setError(sendError.message);
      return;
    }
    setSent(true);
    setCountdown(RESEND_SECONDS);
  };

  const handleResend = async () => {
    setError(null);
    setCode("");

    // Same reasoning as handleSend — see there.
    if (intent === null && emailStatus === "unregistered") {
      setError("We couldn't find an account with that email — create one instead, above.");
      return;
    }

    setBusy("send");
    const { error: sendError } = await sendEmailCode(email.trim(), { createUser: intent !== null });
    setBusy(null);
    if (sendError) {
      // Fallback only — see handleSend.
      if (intent !== null) setError(sendError.message);
      setCountdown(RESEND_SECONDS);
      return;
    }
    setCountdown(RESEND_SECONDS);
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length < 6) return;
    setError(null);
    setBusy("verify");
    const { data, error: verifyError } = await verifyEmailCode(email.trim(), code);
    setBusy(null);
    if (verifyError) {
      setError("That code didn't work — check it and try again.");
      return;
    }
    const userId = data.session?.user.id;
    if (!userId) {
      setError("Something went wrong. Please try again.");
      return;
    }
    await finish(userId);
  };

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    clearPasswordResetPending();
    setError(null);
    setShowPassword(false);
    setBusy("password");
    const { data, error: signInError } = await signInWithPassword(email.trim(), password);
    setBusy(null);
    if (signInError || !data.session) {
      setError(
        "That email and password don't match. If you signed up with Apple or Google and never set a password, use that button — or get a code instead.",
      );
      return;
    }
    await finish(data.session.user.id);
  };

  const switchToCode = () => {
    setMode("code");
    setError(null);
    setPassword("");
    // resolvePostAuthRedirect reads this after the code is verified and routes
    // to /create-password, so the notice below is actually kept.
    setPasswordResetPending();
    setNotice("No problem — we'll email you a 6-digit code, and you can set a new password after.");
  };

  const mm = String(Math.floor(countdown / 60)).padStart(2, "0");
  const ss = String(countdown % 60).padStart(2, "0");

  // Same screen as every other pre-onboarding session check (brand-bg #fff /
  // brand-text #0A0A0A are the same values this component used to hardcode
  // directly) — this is the one visitors actually land on first, from
  // /sign-in and the three intent pages, so it gets the same copy/font.
  if (checkingSession) {
    return <OnboardingChecking />;
  }

  return (
    <div data-onboarding className="min-h-dvh bg-white text-[#0A0A0A] flex flex-col">
      <header className="px-4 min-[360px]:px-6 sm:px-10 py-6 flex items-center justify-between">
        <Link to="/" className="flex items-baseline gap-0.5">
          <img src={logoO} alt="" className="h-9 w-auto translate-y-0.5" />
          <span className="text-lg tracking-tight leading-none">akmonte</span>
        </Link>
        <Link
          to="/"
          className="text-[11px] uppercase tracking-widest hover:text-[#2151F5] transition-colors"
        >
          ← Back
        </Link>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 min-[360px]:px-6 py-10">
        <div className="w-full max-w-sm">
          <div className="text-center mb-10">
            <h1 className="font-serif text-[32px] min-[360px]:text-4xl sm:text-5xl leading-tight">
              {title}
            </h1>
            <p className="mt-3 text-sm text-[#0A0A0A]/70">{subtitle}</p>
          </div>

          {/* From the third Apple/Google round trip that came back signed out:
              one miss is noise, three is a pattern worth naming. */}
          {oauthFail.fails >= 3 && (
            <div
              role="status"
              className="mb-5 rounded-2xl border border-[#0A0A0A]/10 bg-[#0A0A0A]/[0.03] px-4 py-3 text-left animate-in fade-in duration-300"
            >
              <p className="text-sm font-medium text-[#0A0A0A]">Didn&rsquo;t work? Try again.</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-[#0A0A0A]/60">
                {oauthFail.provider === "apple" ? "Apple" : "Google"} sign-in didn&rsquo;t go
                through. Give it another go, or use your email below — it&rsquo;s just as quick.
              </p>
            </div>
          )}

          {signInOrder ? (
            <>
              {providerButtons}
              {passkeyReady ? (
                <>
                  {dividerWith("or")}
                  {passkeyButton}
                  {passkeyError && (
                    <div className="mt-3">
                      <FormError>{passkeyError}</FormError>
                    </div>
                  )}
                  {dividerWith("or sign in with email")}
                </>
              ) : (
                dividerWith("or sign in with email")
              )}
            </>
          ) : appleAbovePasskey ? (
            <>
              <div className="flex flex-col gap-3">
                {appleButton}
                {passkeyButton}
              </div>
              {dividerWith("or")}
              {googleButton}
              {dividerWith(
                mode === "password" ? "or sign in with email" : "or continue with email",
              )}
            </>
          ) : (
            <>
              {passkeyReady && (
                <>
                  {passkeyButton}
                  {dividerWith("or")}
                </>
              )}

              {!emailFirst && (
                <>
                  {providerButtons}
                  {dividerWith(
                    mode === "password" ? "or sign in with email" : "or continue with email",
                  )}
                </>
              )}
            </>
          )}

          {notice && <p className="mb-4 text-xs text-[#0A0A0A]/60 text-center">{notice}</p>}

          {/* Onboarding pages (intent set): this email already belongs to
              someone — steer them to sign in rather than let them quietly
              re-authenticate into their existing account through what still
              reads as a signup screen. */}
          {intent !== null && emailStatus === "registered" && !hasPassword && (
            <div className="mb-4 rounded-xl border border-[#2151F5]/20 bg-[#2151F5]/5 px-4 py-3 text-xs text-[#0A0A0A]/70">
              {noPasswordHint}
            </div>
          )}
          {/* Password form, but this account has none to type: an OAuth-only
              or code-only account. A code signs them in, and the post-auth
              redirect (needsPassword) then has them create one. */}
          {intent === null &&
            mode === "password" &&
            emailStatus === "registered" &&
            !hasPassword && (
              <div className="mb-4 rounded-xl border border-[#2151F5]/20 bg-[#2151F5]/5 px-4 py-3 text-xs text-[#0A0A0A]/70">
                {noPasswordHint}
              </div>
            )}
          {intent !== null && emailStatus === "registered" && hasPassword && (
            <div className="mb-4 rounded-xl border border-[#2151F5]/20 bg-[#2151F5]/5 px-4 py-3 text-xs text-[#0A0A0A]/70">
              You already have an account with this email.
              {mode !== "password" && (
                <button
                  type="button"
                  onClick={() => {
                    clearPasswordResetPending();
                    setMode("password");
                    setError(null);
                  }}
                  className="ml-1 font-medium text-[#2151F5] underline underline-offset-2"
                >
                  Sign in with your password
                </button>
              )}
            </div>
          )}

          {/* /sign-in (no intent): the inverse case — don't let a typo or a
              genuinely new visitor sit here guessing why "Sign in" won't work. */}
          {intent === null && emailStatus === "unregistered" && (
            <div className="mb-4 rounded-xl border border-[#0A0A0A]/10 bg-[#0A0A0A]/5 px-4 py-3 text-xs text-[#0A0A0A]/70">
              We couldn&apos;t find an account with that email.{" "}
              <Link
                to="/no-account"
                className="font-medium text-[#2151F5] underline underline-offset-2"
              >
                Create one instead
              </Link>
            </div>
          )}

          {mode === "password" ? (
            <form onSubmit={handlePasswordSignIn} className="space-y-3">
              <label htmlFor="auth-email" className="sr-only">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.com"
                className="w-full rounded-full border border-[#0A0A0A]/25 bg-transparent px-5 py-3.5 text-sm placeholder:text-[#0A0A0A]/40 focus:outline-none focus:border-[#2151F5] transition-colors"
              />
              <label htmlFor="auth-password" className="sr-only">
                Password
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  // Edge draws an eye of its own.
                  className="w-full rounded-full border border-[#0A0A0A]/25 bg-transparent py-3.5 pl-5 pr-14 text-sm [&::-ms-reveal]:hidden placeholder:text-[#0A0A0A]/40 focus:outline-none focus:border-[#2151F5] transition-colors"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-controls="auth-password"
                  // Keeps the keyboard up and the cursor where it was.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 right-1 flex w-12 items-center justify-center rounded-full text-[#0A0A0A]/55 hover:text-[#0A0A0A]"
                >
                  {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
              <button
                type="submit"
                disabled={busy === "password"}
                className="w-full rounded-full bg-[#2151F5] text-white py-3.5 text-sm font-medium uppercase tracking-widest hover:bg-[#2151F5]/90 hover:scale-[1.01] transition-all duration-300 disabled:opacity-60"
              >
                {busy === "password" ? <Spinner className="align-middle" /> : "Sign in"}
              </button>
              <FormError>{error}</FormError>
              <button
                type="button"
                onClick={
                  intent === null
                    ? switchToCode
                    : () => {
                        // Reached via the "you already have an account"
                        // banner, not a forgotten password — no reset flag,
                        // so verifying the code lands straight on their
                        // profile (or /switching-roles) via the normal
                        // resolvePostAuthRedirect path, same as it would for
                        // any other returning user.
                        setMode("code");
                        setError(null);
                        setNotice(null);
                      }
                }
                className="w-full text-[11px] uppercase tracking-widest text-[#0A0A0A]/60 underline underline-offset-2 hover:text-[#0A0A0A] transition-colors pt-2"
              >
                {intent === null
                  ? "Forgot password? Email me a code"
                  : "Sign in with a code instead"}
              </button>
            </form>
          ) : !sent ? (
            <form onSubmit={handleSend} className="space-y-3">
              <label htmlFor="auth-email" className="sr-only">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.com"
                className="w-full rounded-full border border-[#0A0A0A]/25 bg-transparent px-5 py-3.5 text-sm placeholder:text-[#0A0A0A]/40 focus:outline-none focus:border-[#2151F5] transition-colors"
              />
              <button
                type="submit"
                disabled={busy === "send"}
                className="w-full rounded-full bg-[#2151F5] text-white py-3.5 text-sm font-medium uppercase tracking-widest hover:bg-[#2151F5]/90 hover:scale-[1.01] transition-all duration-300 disabled:opacity-60"
              >
                {busy === "send" ? <Spinner className="align-middle" /> : "Email me a code"}
              </button>
              <FormError>{error}</FormError>
              {/* Hidden only on the onboarding pages once the registered-email
                  banner above is already showing its own "Sign in with your
                  password" action — no need to offer the same switch twice.
                  /sign-in never renders that banner for a registered email
                  (there's nothing to warn about — that's the expected case
                  there), so this stays the only way there to reach password
                  mode from the code view and must not be hidden. */}
              {!(intent !== null && emailStatus === "registered") && (
                <button
                  type="button"
                  onClick={() => {
                    clearPasswordResetPending();
                    setMode("password");
                    setError(null);
                    setNotice(null);
                  }}
                  className="w-full text-[11px] uppercase tracking-widest text-[#0A0A0A]/60 hover:text-[#0A0A0A] transition-colors pt-2"
                >
                  Already have a password? Sign in
                </button>
              )}
            </form>
          ) : (
            <div className="text-center space-y-4">
              <div className="rounded-2xl border border-[#0A0A0A]/15 px-6 py-8">
                <p className="font-serif text-2xl">Check your email</p>
                <p className="mt-2 text-sm text-[#0A0A0A]/70">
                  We sent a 6-digit code to <span className="text-[#0A0A0A]">{email}</span>. It
                  expires in a few minutes. Not in your inbox? On Gmail, look under the Updates tab
                  or in Spam.
                </p>
              </div>

              <form onSubmit={handleVerify} className="space-y-3">
                <CodeInput value={code} onChange={setCode} disabled={busy === "verify"} />
                <button
                  type="submit"
                  disabled={busy === "verify" || code.length < 6}
                  className="w-full rounded-full bg-[#2151F5] text-white py-3.5 text-sm font-medium uppercase tracking-widest hover:bg-[#2151F5]/90 hover:scale-[1.01] transition-all duration-300 disabled:opacity-60"
                >
                  {busy === "verify" ? <Spinner className="align-middle" /> : "Verify code"}
                </button>
              </form>

              <FormError>{error}</FormError>

              <div className="text-sm text-[#0A0A0A]/70">
                {countdown > 0 ? (
                  <span>
                    Resend code in{" "}
                    <span className="text-[#0A0A0A] tabular-nums">
                      {mm}:{ss}
                    </span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleResend}
                    disabled={busy === "send"}
                    className="text-[#2151F5] uppercase tracking-widest text-[11px] font-medium hover:underline disabled:opacity-60"
                  >
                    Resend code
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSent(false);
                  setEmail("");
                  setCode("");
                  setError(null);
                }}
                className="text-[11px] uppercase tracking-widest text-[#0A0A0A]/60 hover:text-[#0A0A0A] transition-colors"
              >
                Use a different email
              </button>
            </div>
          )}

          {intent === null && (
            <Link
              to="/no-account"
              className="mt-8 block text-center text-[11px] uppercase tracking-widest text-[#0A0A0A]/60 underline underline-offset-2 hover:text-[#0A0A0A] transition-colors"
            >
              Create a new account
            </Link>
          )}

          {emailFirst && !signInOrder && (
            <>
              {dividerWith(APPLE_SIGN_IN_ENABLED ? "or" : "or continue with Google")}
              {providerButtons}
            </>
          )}

          <p className="mt-6 text-center text-[11px] text-[#0A0A0A]/50 leading-relaxed">
            By continuing, you agree to our{" "}
            <Link to="/terms" className="underline hover:text-[#2151F5]">
              Terms
            </Link>{" "}
            and{" "}
            <Link to="/privacy" className="underline hover:text-[#2151F5]">
              Privacy Policy
            </Link>
            .
          </p>
        </div>
      </main>
    </div>
  );
}

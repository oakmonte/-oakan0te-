import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { clearOAuthAttempts, finishGoogleSignIn, resolvePostAuthRedirect } from "@/lib/auth";
import {
  APPLE_LINK_PARAM,
  clearAppleAccountLink,
  finishAppleAccountLink,
} from "@/lib/apple-account-link";
import { isNativeApp } from "@/lib/native/platform";
import { appBounceUrl, isAppReturn } from "@/lib/native/oauth";
import {
  BUYER_RETURN_PARAM,
  buyerReturnFromState,
  decodeBuyerReturn,
  isKnownReturnHost,
  takeBuyerReturn,
} from "@/lib/oauth-shared";

/** A store shopper's Google/Apple return (buyer-session.ts): the store page to
 *  hand it back to, with what the provider sent, or null if this isn't one. */
function buyerBounce(here: URL): URL | null {
  const hash = new URLSearchParams(here.hash.replace(/^#/, ""));
  const google = buyerReturnFromState(hash.get("state"));
  if (google) {
    google.hash = here.hash;
    return google;
  }
  // Apple's return names the store page in the query -- or, when Supabase
  // dropped that, in the cookie the store page left (oauth-shared.ts). Only
  // for an Apple-shaped return (a code or an error), so a stale cookie can
  // never catch an ordinary visit here.
  const fromQuery = decodeBuyerReturn(here.searchParams.get(BUYER_RETURN_PARAM));
  const appleShaped = here.searchParams.has("code") || here.searchParams.has("error");
  const fromCookie = appleShaped ? takeBuyerReturn() : null;
  const apple = fromQuery ?? fromCookie;
  if (!apple) return null;
  for (const key of ["code", "error", "error_code", "error_description"]) {
    const value = here.searchParams.get(key);
    if (value !== null) apple.searchParams.set(key, value);
  }
  return apple;
}

/** Only ever bounces to an address Oakmonte itself serves (oakmonte.store, a
 *  store subdomain, this same host). Never a seller's own domain: whoever
 *  controls a domain's DNS controls what answers there, so a "store" domain
 *  could be anyone's server, and the sign-in this carries would be theirs to
 *  use. Shoppers on a custom domain sign in with the email code instead
 *  (buyerOAuthAvailable). */
function safeBuyerReturn(target: URL): boolean {
  const local = target.hostname === "localhost" || target.hostname.endsWith(".localhost");
  if (target.protocol !== "https:" && !local) return false;
  return isKnownReturnHost(target.hostname, window.location.hostname);
}

export const Route = createFileRoute("/auth/callback")({
  head: () => ({ meta: [{ title: "Signing you in — Oakmonte" }] }),
  component: AuthCallback,
});

function AuthCallback() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [appBounce, setAppBounce] = useState<string | null>(null);

  useEffect(() => {
    // A sign-in the Android/iOS app started, landing in the phone's browser
    // instead of the app (its App Link wasn't taken). This browser has neither
    // the nonce nor the PKCE verifier, so it can't finish -- hand everything
    // on to the app, which can. See src/lib/native/oauth.ts.
    const here = new URL(window.location.href);

    // Linking starts in Account settings and must return to that account,
    // even when Apple supplies a different email. Skip sign-in onboarding.
    if (here.searchParams.get(APPLE_LINK_PARAM) === "1") {
      let cancelled = false;
      void finishAppleAccountLink(here).then((linked) => {
        if (cancelled) return;
        clearAppleAccountLink();
        navigate({
          to: "/settings",
          search: { appleLink: linked ? "linked" : "failed" },
          replace: true,
        });
      });
      return () => {
        cancelled = true;
      };
    }

    // A store shopper signing in (Google or Apple): straight back to the store
    // page they started from, which finishes it. Nothing is signed in here.
    const buyer = buyerBounce(here);
    if (buyer) {
      window.history.replaceState(null, "", here.pathname);
      if (safeBuyerReturn(buyer)) window.location.replace(buyer.toString());
      else setError("That sign-in link isn't valid. Go back to the store and try again.");
      return;
    }

    if (isAppReturn(here) && !isNativeApp()) {
      const target = appBounceUrl(here, /Android/i.test(navigator.userAgent));
      setAppBounce(target);
      window.location.replace(target);
      return;
    }

    let cancelled = false;
    const hashError = new URLSearchParams(window.location.hash.replace(/^#/, "")).get(
      "error_description",
    );
    const qsError = new URLSearchParams(window.location.search).get("error_description");
    if (hashError || qsError) {
      setError(hashError || qsError);
      return;
    }

    const finishSignIn = async (userId: string) => {
      clearOAuthAttempts();
      // Signed in from the staff page ("Continue with Google" there): go back
      // to it. One-shot, and only ever to /staff, so it can't redirect anywhere else.
      try {
        if (localStorage.getItem("oak-staff-return") === "1") {
          localStorage.removeItem("oak-staff-return");
          navigate({ to: "/staff", replace: true });
          return;
        }
      } catch {
        // Storage blocked: fall through to the normal landing page.
      }
      const redirect = await resolvePostAuthRedirect(userId);
      navigate({ ...redirect, replace: true });
    };

    (async () => {
      // A Google return carries an ID token rather than a code; hand it to
      // Supabase first (see signInWithGoogle).
      const google = await finishGoogleSignIn();
      if (cancelled) return;
      if (google?.error) {
        setError(google.error);
        return;
      }
      // Give supabase-js a tick to hydrate session from URL
      for (let i = 0; i < 30; i++) {
        const { data } = await supabase.auth.getSession();
        if (cancelled) return;
        if (data.session) {
          await finishSignIn(data.session.user.id);
          return;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      if (!cancelled) setError("Could not complete sign-in. Please try again.");
    })();

    return () => {
      cancelled = true;
    };
  }, [navigate]);

  return (
    <div className="min-h-dvh bg-brand-bg text-brand-text flex items-center justify-center px-6">
      <div className="text-center max-w-sm">
        {appBounce ? (
          <>
            <h1 className="font-serif text-3xl mb-3">Almost there</h1>
            <p className="text-sm text-brand-text/70 mb-6">
              Open the Oakmonte app to finish signing in.
            </p>
            <a
              href={appBounce}
              className="inline-block rounded-full bg-brand-text px-6 py-3 text-sm font-semibold text-brand-bg"
            >
              Open the Oakmonte app
            </a>
          </>
        ) : error ? (
          <>
            <h1 className="font-serif text-3xl mb-3">Sign-in failed</h1>
            <p className="text-sm text-brand-text/70 mb-6">{error}</p>
            <Link
              to="/sign-in"
              className="text-[11px] uppercase tracking-widest text-brand-accent hover:underline"
            >
              Try again
            </Link>
          </>
        ) : (
          <>
            <h1 className="font-serif text-3xl mb-3">Signing you in…</h1>
            <p className="text-sm text-brand-text/70">One moment.</p>
          </>
        )}
      </div>
    </div>
  );
}

import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { clearOAuthAttempts, finishGoogleSignIn, resolvePostAuthRedirect } from "@/lib/auth";
import { isNativeApp } from "@/lib/native/platform";
import { appBounceUrl, isAppReturn } from "@/lib/native/oauth";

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

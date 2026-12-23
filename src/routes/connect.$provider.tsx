import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { authedFetch } from "@/lib/authed-fetch";
import { isNativeApp } from "@/lib/native/platform";
import { APP_STATE_PREFIX, appConnectBounceUrl } from "@/lib/native/oauth";

// Where a seller's Shopify / Instagram connect lands after the provider's
// consent screen (the provider's redirect passes straight through to here).
// Nothing is connected until this page, signed in, posts the provider's
// answer back: the server only accepts it from the seller who started it
// (connect-state.server.ts). An attempt the app started, landing here in the
// phone's browser, goes back to the app first and finishes there.

const PROVIDERS = {
  shopify: { name: "Shopify", api: "/api/shopify/callback", back: "/store/products/upload" },
  instagram: { name: "Instagram", api: "/api/instagram/callback", back: "/store/instagram" },
} as const;

type Provider = keyof typeof PROVIDERS;

export const Route = createFileRoute("/connect/$provider")({
  head: () => ({ meta: [{ title: "Connecting — Oakmonte" }] }),
  component: ConnectReturn,
});

function ConnectReturn() {
  const { provider } = Route.useParams();
  const known = provider in PROVIDERS ? PROVIDERS[provider as Provider] : null;
  const [error, setError] = useState<string | null>(null);
  const [appBounce, setAppBounce] = useState<string | null>(null);

  useEffect(() => {
    if (!known) return;
    const search = window.location.search;
    const state = new URLSearchParams(search).get("state") ?? "";

    if (state.startsWith(APP_STATE_PREFIX) && !isNativeApp()) {
      const target = appConnectBounceUrl(provider, search, /Android/i.test(navigator.userAgent));
      setAppBounce(target);
      window.location.replace(target);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await authedFetch(known.api, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: search }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          redirect?: string;
          error?: string;
        };
        if (cancelled) return;
        if (res.ok && data.redirect?.startsWith("/")) {
          window.location.replace(data.redirect);
          return;
        }
        setError(
          res.status === 401
            ? `Sign in to your store on this device, then connect ${known.name} again.`
            : (data.error ?? `Couldn't connect ${known.name}. Try again.`),
        );
      } catch {
        if (!cancelled) setError(`Couldn't connect ${known.name}. Try again.`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [known, provider]);

  const title = !known
    ? "Nothing to connect"
    : appBounce
      ? "Almost there"
      : error
        ? `${known.name} isn't connected`
        : `Connecting ${known.name}…`;

  return (
    <div className="min-h-dvh bg-brand-bg text-brand-text flex items-center justify-center px-6">
      <div className="text-center max-w-sm">
        <h1 className="font-serif text-3xl mb-3">{title}</h1>
        {appBounce ? (
          <>
            <p className="text-sm text-brand-text/70 mb-6">
              Open the Oakmonte app to finish connecting.
            </p>
            <a
              href={appBounce}
              className="inline-block rounded-full bg-brand-text px-6 py-3 text-sm font-semibold text-brand-bg"
            >
              Open the Oakmonte app
            </a>
          </>
        ) : error || !known ? (
          <>
            {error && <p className="text-sm text-brand-text/70 mb-6">{error}</p>}
            <Link
              to={known?.back ?? "/store"}
              className="text-[11px] uppercase tracking-widest text-brand-accent hover:underline"
            >
              Back to your store
            </Link>
          </>
        ) : (
          <p className="text-sm text-brand-text/70">One moment.</p>
        )}
      </div>
    </div>
  );
}

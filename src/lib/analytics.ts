import type { CaptureOptions, CaptureResult, PostHog } from "posthog-js";

/** Product analytics (PostHog). Off -- every call a no-op -- unless
 *  VITE_PUBLIC_POSTHOG_KEY is set, and never on the server.
 *
 *  - posthog-js loads after the page is up, from its own chunk: nothing on
 *    the first paint waits for it, and calls made before it arrives queue.
 *  - Events go through /relay/<region> on our own domain (routeRules in
 *    vite.config.ts, a Vercel CDN rewrite -- no function runs), so blockers
 *    that drop *.posthog.com don't drop them. That covers store subdomains
 *    and custom domains too: they're served by the same deploy.
 *  - What leaves the phone is deliberately small: no session recording, no
 *    surveys or remote scripts, autocapture with every element's text and
 *    attributes masked (a tapped message bubble must not send its words), and
 *    URLs stripped of #fragments and every query parameter but campaign tags
 *    (auth redirects carry tokens there). Buyers stay anonymous; only a
 *    signed-in, non-anonymous account is identified, by its user id alone.
 *
 *  Region: VITE_PUBLIC_POSTHOG_REGION = "eu" for an EU project, else US. */

const KEY = import.meta.env.VITE_PUBLIC_POSTHOG_KEY as string | undefined;
const REGION = import.meta.env.VITE_PUBLIC_POSTHOG_REGION === "eu" ? "eu" : "us";

let loading: Promise<PostHog | null> | null = null;
let analyticsClient: PostHog | null = null;

function enabled(): boolean {
  return typeof window !== "undefined" && !!KEY;
}

/** Query parameters worth keeping on a URL: where a visit came from. */
const KEEP_PARAM = /^(utm_[a-z]+|ref|gclid|fbclid|ttclid)$/i;

/** A URL without its fragment or any parameter that isn't a campaign tag.
 *  Not a URL (or not ours to judge): returned as is. */
export function cleanUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (!KEEP_PARAM.test(key)) url.searchParams.delete(key);
  }
  return url.toString();
}

const URL_PROPS = [
  "$current_url",
  "$referrer",
  "$initial_current_url",
  "$initial_referrer",
  "$prev_pageview_url",
];

function scrubUrls(props: Record<string, unknown> | undefined) {
  if (!props) return;
  for (const key of URL_PROPS) {
    const v = props[key];
    if (typeof v === "string") props[key] = cleanUrl(v);
  }
}

export function scrubEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return event;
  scrubUrls(event.properties);
  scrubUrls(event.$set as Record<string, unknown> | undefined);
  scrubUrls(event.$set_once as Record<string, unknown> | undefined);
  return event;
}

function load(): Promise<PostHog | null> {
  if (!enabled()) return Promise.resolve(null);
  loading ??= import("posthog-js")
    .then(({ default: posthog }) => {
      posthog.init(KEY!, {
        api_host: `/relay/${REGION}`,
        ui_host: `https://${REGION}.posthog.com`,
        defaults: "2026-08-30",
        capture_pageview: "history_change",
        person_profiles: "identified_only",
        autocapture: true,
        mask_all_text: true,
        mask_all_element_attributes: true,
        disable_session_recording: true,
        disable_surveys: true,
        disable_product_tours: true,
        disable_conversations: true,
        disable_web_experiments: true,
        disable_external_dependency_loading: true,
        // No feature flags in use: skip the /flags request on every load.
        advanced_disable_flags: true,
        respect_dnt: true,
        before_send: scrubEvent,
      });
      analyticsClient = posthog;
      return posthog;
    })
    .catch(() => null);
  return loading;
}

/** Starts analytics once the page is idle. Called once, from the root. */
export function startAnalytics() {
  if (!enabled()) return;
  const go = () => void load();
  if ("requestIdleCallback" in window) window.requestIdleCallback(go, { timeout: 4000 });
  else setTimeout(go, 1500);
}

/** Records one event. Never put personal data (names, emails, phone numbers,
 *  addresses, message text) in `props`: ids and amounts only. */
export function track(event: string, props?: Record<string, unknown>, options?: CaptureOptions) {
  if (!enabled()) return;
  void load().then((ph) => ph?.capture(event, props, options));
}

/** Links later order outcomes to the buyer's checkout without waiting for the SDK. */
export function checkoutAnalyticsId(): string | undefined {
  if (!analyticsClient || analyticsClient.has_opted_out_capturing()) return;
  if (navigator.doNotTrack === "1" || navigator.doNotTrack === "yes") return;
  return analyticsClient.get_distinct_id();
}

/** Ties this device's events to an account, or lets go of one. `null` on a
 *  page that never identified anyone does nothing; after a sign-out it
 *  starts a fresh anonymous id, so the next person on this phone isn't
 *  counted as the seller who left. */
export function identifyAnalytics(userId: string | null) {
  if (!enabled()) return;
  void load().then((ph) => {
    if (!ph) return;
    const identified = ph.get_property("$user_state") === "identified";
    if (userId) {
      if (ph.get_distinct_id() === userId) return;
      // A different account on this phone: don't merge it into the last one.
      if (identified) ph.reset();
      ph.identify(userId);
    } else if (identified) {
      ph.reset();
    }
  });
}

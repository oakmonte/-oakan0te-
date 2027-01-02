import { useEffect, useState, useSyncExternalStore } from "react";
import { analyticsAvailable, chooseAnalytics } from "@/lib/analytics";
import {
  analyticsChoice,
  doNotTrack,
  mayAskOn,
  onAnalyticsChoice,
  type AnalyticsChoice,
} from "@/lib/analytics-choice";

/** The test site has no PostHog key, so nothing is counted there, but the
 *  question has to be seen before it goes live. */
function canAsk(): boolean {
  if (doNotTrack() || window.self !== window.top) return false; // or a seller's preview
  return analyticsAvailable() || window.location.hostname.endsWith(".vercel.app");
}

/** Long enough to see the page first. */
const WAIT_MS = 2500;

function useChoice(): AnalyticsChoice | null {
  return useSyncExternalStore(onAnalyticsChoice, analyticsChoice, () => null);
}

/** "Can Oakmonte count your visit?" Shown until answered; nothing is counted
 *  before a yes. Not a pop-up: the page behind it keeps working. */
export function AnalyticsQuestion({ pathname }: { pathname: string }) {
  const choice = useChoice();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!canAsk()) return;
    const timer = setTimeout(() => setReady(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  if (!ready || choice || !mayAskOn(pathname)) return null;
  // Storefronts and the dashboard have a bar along the bottom.
  const hasBar = /^\/(shop|store|home)/.test(pathname);
  const button =
    "h-11 flex-1 rounded-full bg-white text-[15px] font-semibold text-[#111] active:scale-[0.98]";
  return (
    <section
      aria-label="Counting visits"
      // Under a product or collection page (z-80 and up), or it sits on Buy Now.
      className="oak-motion-fade fixed inset-x-3 z-[70] mx-auto max-w-[400px] rounded-[24px] border border-white/15 bg-[#161616] p-4 text-white shadow-2xl"
      style={{ bottom: `calc(env(safe-area-inset-bottom) + ${hasBar ? 84 : 16}px)` }}
    >
      <p className="text-[15px] font-semibold">Can Oakmonte count your visit?</p>
      <p className="mt-1 text-[13.5px] leading-snug text-white/75">
        It shows what&apos;s working. We never see what you type.{" "}
        <a href="/privacy#cookies" className="underline underline-offset-2">
          Learn more
        </a>
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" className={button} onClick={() => chooseAnalytics("no")}>
          No
        </button>
        <button type="button" className={button} onClick={() => chooseAnalytics("yes")}>
          Yes
        </button>
      </div>
    </section>
  );
}

/** The same answer, to see or change, on the privacy page. */
export function AnalyticsSwitch() {
  const choice = useChoice();
  const [blocked, setBlocked] = useState(false);
  useEffect(() => setBlocked(doNotTrack()), []);
  const on = choice === "yes" && !blocked;
  return (
    <div className="flex items-center justify-between gap-4 border border-brand-text/15 p-4">
      <div>
        <p id="count-visits" className="font-semibold">
          Count my visits
        </p>
        <p className="text-[13px] opacity-70">
          {blocked ? "Off, because your browser asks not to be tracked." : on ? "On" : "Off"}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="count-visits"
        disabled={blocked}
        onClick={() => chooseAnalytics(on ? "no" : "yes")}
        className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors disabled:opacity-40 ${on ? "bg-[#1f8a4c]" : "bg-brand-text/25"}`}
      >
        <span
          className={`absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`}
        />
      </button>
    </div>
  );
}

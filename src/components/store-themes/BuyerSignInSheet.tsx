import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import {
  sendBuyerCode,
  signInBuyerWithApple,
  signInBuyerWithGoogle,
  verifyBuyerCode,
} from "@/lib/buyer-session";
import { isNativeApp } from "@/lib/native/platform";
import { buyerOAuthAvailable } from "@/lib/oauth-shared";
import { AppleIcon, GoogleIcon } from "@/components/auth-icons";
import { useOverlayHistory } from "@/hooks/use-overlay-history";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** A store's shopper signing in: Google, Apple, or their email and then the
 *  code we send it. It
 *  signs in the store's buyer (buyer-session.ts), never an Oakmonte seller
 *  account, and keeps their bag, orders and offers. Same sheet shape as
 *  OfferSheet. */
export function BuyerSignInSheet({
  onClose,
  onDone,
  title = "Sign in",
  intro = "Keep your orders and offers, and see them on any phone. No password.",
}: {
  onClose: () => void;
  onDone?: () => void;
  /** Heading and line under it on the first step; a prompt after the buyer
   *  sent something says why it's worth signing in now. */
  title?: string;
  intro?: string;
}) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  useOverlayHistory(true, onClose);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const cleanEmail = email.trim().toLowerCase();
  const emailOk = EMAIL.test(cleanEmail);
  const codeOk = /^\d{6,8}$/.test(code);

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (reason) {
      setError(friendly((reason as Error).message));
    } finally {
      setBusy(false);
    }
  }

  const send = () =>
    run(async () => {
      await sendBuyerCode(cleanEmail);
      setStep("code");
    });

  // Google and Apple leave the page; the store page finishes the sign-in when
  // it loads again (buyer-session.ts). Busy stays on until the page goes.
  const [leaving, setLeaving] = useState<"google" | "apple" | null>(null);
  const viaProvider = async (provider: "google" | "apple") => {
    if (busy || leaving) return;
    setLeaving(provider);
    setError(null);
    try {
      await (provider === "google" ? signInBuyerWithGoogle() : signInBuyerWithApple());
    } catch (reason) {
      setLeaving(null);
      setError((reason as Error).message || "Something went wrong. Try again.");
    }
  };
  // Google refuses to sign in inside an app's web view (the seller trying
  // their store in the Oakmonte app), and a seller's own domain can't safely
  // receive the sign-in back (oauth-shared.ts); email works everywhere.
  const providers = !isNativeApp() && buyerOAuthAvailable();

  const verify = () =>
    run(async () => {
      await verifyBuyerCode(cleanEmail, code);
      onDone?.();
      onClose();
    });

  return createPortal(
    <div className="fixed inset-0 z-[210]" role="dialog" aria-modal="true" aria-label="Sign in">
      <div
        className="absolute inset-0 bg-black/50 transition-opacity duration-200"
        style={{ opacity: shown ? 1 : 0 }}
        onClick={onClose}
      />
      <div
        className="absolute inset-x-0 bottom-0 mx-auto max-w-lg rounded-t-[28px] bg-white px-4 pt-4 text-[#111] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
        style={{
          transform: shown ? "translateY(0)" : "translateY(100%)",
          paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)",
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-semibold">
            {step === "email" ? title : "Enter your code"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1 grid h-10 w-10 place-items-center rounded-full active:bg-black/5"
          >
            <X size={20} />
          </button>
        </div>

        <p className="mt-1 text-[14px] leading-snug text-black/55">
          {step === "email"
            ? intro
            : `We sent a code to ${cleanEmail}. Not there? Check Gmail's Updates tab or Spam.`}
        </p>

        {step === "email" && providers && (
          <>
            <div className="mt-4 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => void viaProvider("google")}
                disabled={busy || !!leaving}
                className="flex h-12 w-full items-center justify-center gap-2.5 rounded-full border border-black/25 bg-white text-[15.5px] font-semibold text-[#111] active:scale-[0.98] disabled:opacity-60"
              >
                {leaving === "google" ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <GoogleIcon />
                )}
                Continue with Google
              </button>
              <button
                type="button"
                onClick={() => void viaProvider("apple")}
                disabled={busy || !!leaving}
                className="flex h-12 w-full items-center justify-center gap-2.5 rounded-full bg-black text-[15.5px] font-semibold text-white active:scale-[0.98] disabled:opacity-60"
              >
                {leaving === "apple" ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <AppleIcon />
                )}
                Continue with Apple
              </button>
            </div>
            <div className="mt-4 flex items-center gap-3 text-[13px] text-black/45">
              <span className="h-px flex-1 bg-black/15" />
              or use your email
              <span className="h-px flex-1 bg-black/15" />
            </div>
          </>
        )}

        {step === "email" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (emailOk) void send();
            }}
          >
            <input
              autoFocus={!providers}
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              aria-label="Email"
              className="mt-4 h-14 w-full rounded-2xl border border-black/30 px-4 text-[16px] outline-none focus:border-[#2151f5]"
            />
            {error && <p className="mt-2 text-[13.5px] text-red-600">{error}</p>}
            <button
              type="submit"
              disabled={!emailOk || busy}
              className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#2151f5] text-[16px] font-semibold text-white active:scale-[0.98] disabled:opacity-40"
            >
              {busy && <Loader2 size={18} className="animate-spin" />}
              Email me a code
            </button>
          </form>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (codeOk) void verify();
            }}
          >
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
              placeholder="123456"
              aria-label="Code"
              className="mt-4 h-14 w-full rounded-2xl border border-black/30 px-4 text-center text-[24px] font-semibold tracking-[0.3em] outline-none focus:border-[#2151f5]"
            />
            {error && <p className="mt-2 text-[13.5px] text-red-600">{error}</p>}
            <button
              type="submit"
              disabled={!codeOk || busy}
              className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#2151f5] text-[16px] font-semibold text-white active:scale-[0.98] disabled:opacity-40"
            >
              {busy && <Loader2 size={18} className="animate-spin" />}
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setCode("");
                setError(null);
                setStep("email");
              }}
              className="mt-2 h-11 w-full text-[14.5px] font-semibold text-black/55"
            >
              Use a different email
            </button>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}

function friendly(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("expired") || m.includes("invalid"))
    return "That code didn't work. Check it, or ask for a new one.";
  if (m.includes("rate") || m.includes("too many") || m.includes("seconds"))
    return "Too many tries. Wait a minute, then try again.";
  return message || "Something went wrong. Try again.";
}

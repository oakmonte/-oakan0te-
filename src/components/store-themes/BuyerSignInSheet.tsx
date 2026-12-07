import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import { sendBuyerCode, verifyBuyerCode } from "@/lib/buyer-session";
import { useOverlayHistory } from "@/hooks/use-overlay-history";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** A store's shopper signing in: their email, then the code we send it. It
 *  signs in the store's buyer (buyer-session.ts), never an Oakmonte seller
 *  account, and keeps their bag, orders and offers. Same sheet shape as
 *  OfferSheet. */
export function BuyerSignInSheet({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone?: () => void;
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
            {step === "email" ? "Sign in" : "Enter your code"}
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
            ? "Keep your orders and offers, and see them on any phone. We'll email you a code, no password."
            : `We sent a code to ${cleanEmail}.`}
        </p>

        {step === "email" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (emailOk) void send();
            }}
          >
            <input
              autoFocus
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

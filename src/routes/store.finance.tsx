import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { markPayoutSaved, markPayoutSkipped } from "@/hooks/use-store-setup-status";
import { useActiveStoreId } from "@/hooks/use-own-store";
import { useHideStoreNav } from "@/components/store/store-nav";
import { useEffect, useState } from "react";
import { Landmark, Clock, Check } from "lucide-react";
import { PayoutAccountSheet } from "@/components/store/PayoutAccountSheet";
import { authedFetch } from "@/lib/authed-fetch";
import { isPasskeySupported, needsPasskeyForInstall, needsPasskeyOffer } from "@/lib/auth";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { payoutStepState } from "@/lib/setup-step-state";
import { DesktopPanel } from "@/components/store/DesktopPanel";
import type { Earnings } from "@/lib/earnings";
import { formatOrderTime, nairaFromKobo } from "@/lib/order-format";
import { AUTO_RELEASE_DAYS } from "@/lib/self-delivery";

type PayoutAccount = {
  bank_name: string;
  account_number: string;
  account_name?: string | null;
  /** Set for a while after the account is changed (payout-hold.ts). */
  holdUntil?: string | null;
  status: string;
};

function maskAccountNumber(number: string) {
  if (number.length <= 4) return number;
  return `•••• ${number.slice(-4)}`;
}

export const Route = createFileRoute("/store/finance")({
  validateSearch: (search: Record<string, unknown>): { checklist?: boolean } => ({
    checklist: search.checklist === true || search.checklist === "true" ? true : undefined,
  }),
  component: FinancePage,
});

function FinancePage() {
  const navigate = useNavigate();
  const { checklist } = Route.useSearch();
  // Arrived from the setup checklist: a focused step, no nav bar.
  useHideStoreNav(!!checklist);
  // undefined = still loading, null = no account saved yet
  const [account, setAccount] = useState<PayoutAccount | null | undefined>(undefined);
  const [sheetOpen, setSheetOpen] = useState(false);
  const { storeId } = useActiveStoreId();
  const [nextBusy, setNextBusy] = useState(false);

  // The active store's account, not the seller's oldest store's.
  const payoutUrl = storeId
    ? `/api/store/payout?storeId=${encodeURIComponent(storeId)}`
    : "/api/store/payout";

  useEffect(() => {
    let cancelled = false;
    authedFetch(payoutUrl)
      .then((res) => res.json())
      .then((body) => {
        if (!cancelled) setAccount(body.account ?? null);
      })
      // Without this, a handler that 500s (or a proxy that returns an HTML
      // error page, so .json() throws) leaves `account` as undefined forever
      // and the page sits on its loading state with nothing to explain why.
      .catch((err) => {
        console.error("payout load failed", err);
        if (!cancelled) setAccount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [payoutUrl]);

  // Revenue and payouts (api.store.earnings.ts). Left out on the setup
  // checklist's focused step, and quietly if it fails: the bank account is
  // what this page can't do without.
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  useEffect(() => {
    if (checklist) return;
    let cancelled = false;
    const url = storeId
      ? `/api/store/earnings?storeId=${encodeURIComponent(storeId)}`
      : "/api/store/earnings";
    authedFetch(url)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: Earnings | null) => {
        if (!cancelled && body && typeof body.totalKobo === "number") setEarnings(body);
      })
      .catch((err) => console.error("earnings load failed", err));
    return () => {
      cancelled = true;
    };
  }, [storeId, checklist]);

  // No account yet: skip quietly. Bank details only matter once there is an
  // order to pay out, and sellers come back for them then -- an "Add a payout
  // account?" prompt here was an interruption, not help. The checklist shows
  // the step grey ("Skipped"), never green.
  function skip() {
    if (storeId) markPayoutSkipped(storeId);
    setSheetOpen(false);
    if (checklist) navigate({ to: "/store" });
  }

  function handleNext() {
    if (!account) {
      skip();
      return;
    }
    void continueToStore();
  }

  // The passkey offer lives here, and only here, on purpose. Someone who has
  // just typed their bank account number is in the middle of setting up a
  // business and reads a security prompt as part of that; the same screen
  // during signup reads as an obstacle and gets skipped. See
  // needsPasskeyForInstall for who is asked (iOS, non-Apple) and why nobody
  // else is.
  //
  // It is also load-bearing for the step three cards further down the
  // checklist. "Get the webapp" asks them to install the app and carry on from
  // inside it, and on iOS the installed app starts signed out -- so the passkey
  // made here is what turns that second sign-in into Face ID instead of a
  // retyped password. Move this earlier or later and that still works; remove
  // it and the install step quietly gets much harder to finish.
  //
  // Deliberately NOT on the "Continue anyway" path below: that seller just
  // declined to enter their details, and asking them for a fingerprint in the
  // same breath throws away the one thing that makes this placement work.
  async function continueToStore() {
    setNextBusy(true);
    try {
      const { data } = await supabase.auth.getUser();
      if (
        needsPasskeyOffer(data.user) &&
        needsPasskeyForInstall(data.user) &&
        (await isPasskeySupported())
      ) {
        navigate({ to: "/passkey", search: { next: "/store" } });
        return;
      }
    } catch (err) {
      // An offer is optional; finishing the checklist step is not. Never let a
      // failed lookup strand someone on a page whose only button did nothing.
      console.error("passkey gate failed", err);
    }
    navigate({ to: "/store" });
  }

  async function handleSave(values: { bankName: string; accountNumber: string; force?: boolean }) {
    const res = await authedFetch(payoutUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    // A non-JSON body means the request never reached the handler at all --
    // most often a missing server env var turning into an error page. Read it
    // as text in that case so the seller gets a status code rather than a
    // parser exception swallowed by the caller.
    const raw = await res.text();
    let body: { account?: PayoutAccount; error?: string; code?: string } = {};
    try {
      body = JSON.parse(raw);
    } catch {
      throw new Error(`The server didn't respond properly (${res.status}). Please try again.`);
    }

    if (!res.ok) {
      // 401 is its own message: the fix is to sign in again, not to retry.
      const err = new Error(
        res.status === 401
          ? "Your session has expired — sign in again and retry."
          : (body.error ?? `Could not save your payout account (${res.status}).`),
      ) as Error & { code?: string };
      // "account_not_found" lets the sheet offer Continue anyway.
      err.code = body.code;
      throw err;
    }

    setAccount(body.account ?? null);
    if (storeId) markPayoutSaved(storeId, body.account?.status ?? "pending");
    setSheetOpen(false);
  }

  return (
    <DesktopPanel>
      <div className="px-4 py-6 md:px-0 md:pt-0">
        <h1 className="text-lg font-semibold mb-1">Finance</h1>
        <p className="text-sm text-sd-ink-muted mb-6">
          {checklist
            ? "Where your payouts go once your store starts selling."
            : "What you've earned, and where your payouts go."}
        </p>

        {earnings && <EarningsCard earnings={earnings} needsAccount={account === null} />}

        {account === undefined && <div className="sd-step-card h-32 animate-pulse" />}

        {account === null && (
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="w-full flex flex-col items-center gap-3 sd-step-card p-8 text-center oak-motion-control animate-in fade-in duration-300"
          >
            <div className="p-3 rounded-full bg-sd-accent-tint">
              <Landmark size={20} className="text-sd-accent-ink" />
            </div>
            <div>
              <p className="text-sm font-medium text-sd-ink">Give us your bank account</p>
              <p className="text-xs text-sd-ink-muted mt-0.5">
                So we know where to send your money.
              </p>
            </div>
          </button>
        )}

        {account && (
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="w-full text-left bg-sd-card-dark text-white rounded-2xl p-5 flex flex-col gap-5 oak-motion-control animate-in fade-in duration-300"
          >
            <div className="flex items-center justify-between">
              <div className="p-2 rounded-full bg-white/10">
                <Landmark size={18} />
              </div>
              {/* Derived, not hardcoded. This badge used to say "Pending
                verification" unconditionally while the copy below promised it
                would "flip to Verified automatically" -- a promise nothing in
                the component could have kept. It now reads the same rule the
                setup checklist's status mark does, so the two screens cannot
                disagree about the same account. */}
              {payoutStepState(true, account.status) === "done" ? (
                <span className="flex items-center gap-1.5 text-[11px] font-medium bg-emerald-400/15 text-emerald-300 rounded-full px-2.5 py-1">
                  <Check size={11} />
                  Verified
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-[11px] font-medium bg-amber-400/15 text-amber-300 rounded-full px-2.5 py-1">
                  <Clock size={11} />
                  Pending verification
                </span>
              )}
            </div>
            <div>
              <p className="text-lg font-mono tracking-wider">
                {maskAccountNumber(account.account_number)}
              </p>
              {account.account_name && (
                <p className="text-sm font-medium mt-1">{account.account_name}</p>
              )}
              <p className="text-sm text-white/70 mt-1">{account.bank_name}</p>
            </div>
          </button>
        )}

        {account && payoutStepState(true, account.status) !== "done" && (
          <p className="text-xs text-sd-ink-faint mt-4 animate-in fade-in duration-300">
            Pending verification
          </p>
        )}
        {account?.holdUntil && (
          <p className="mt-4 text-xs leading-relaxed text-sd-ink-muted animate-in fade-in duration-300">
            You changed your bank account, so payouts to it start{" "}
            {formatOrderTime(account.holdUntil)}. The wait protects you if someone else changed it.
            Not you? Change your password and message Oakmonte right away.
          </p>
        )}

        {sheetOpen && (
          <PayoutAccountSheet
            initial={
              account
                ? { bankName: account.bank_name, accountNumber: account.account_number }
                : null
            }
            onSave={handleSave}
            onClose={() => setSheetOpen(false)}
            onSkip={skip}
          />
        )}

        {/* Only once there's an account to move on from. Without one, the
            way out is the Skip on the bank sheet itself -- a Next here let a
            seller step past without ever opening it. */}
        {checklist && account && (
          <div className="mt-8">
            <button
              type="button"
              onClick={handleNext}
              disabled={nextBusy}
              className="w-full bg-sd-accent text-sd-on-accent text-[15px] font-semibold rounded-full py-4 oak-motion-control active:scale-[0.98] active:bg-sd-accent-pressed disabled:opacity-60"
            >
              Next
            </button>
          </div>
        )}
      </div>
    </DesktopPanel>
  );
}

/** Next payout up top, then total revenue and what has reached the bank.
 *  Every figure is the seller's share, after Oakmonte's 4.5% (earnings.ts). */
function EarningsCard({ earnings, needsAccount }: { earnings: Earnings; needsAccount: boolean }) {
  const { sendingKobo, heldKobo, heldOrders } = earnings;
  const orders = `${heldOrders} order${heldOrders === 1 ? "" : "s"}`;
  const when =
    sendingKobo > 0 && heldKobo > 0
      ? `${nairaFromKobo(sendingKobo)} is on its way to your bank. ${nairaFromKobo(heldKobo)} follows as ${orders} ${heldOrders === 1 ? "is" : "are"} delivered.`
      : sendingKobo > 0
        ? "On its way to your bank."
        : heldKobo > 0
          ? `Paid out when ${orders} ${heldOrders === 1 ? "is" : "are"} delivered, or ${AUTO_RELEASE_DAYS} days after a courier collects ${heldOrders === 1 ? "it" : "them"}.`
          : "Nothing waiting right now. Payouts go out once an order is delivered.";

  return (
    <div className="sd-step-card mb-4 p-4 animate-in fade-in duration-300">
      <p className="text-xs text-sd-ink-muted">Next payout</p>
      <p className="mt-0.5 text-2xl font-semibold text-sd-ink">
        {nairaFromKobo(earnings.nextPayoutKobo)}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-sd-ink-muted">{when}</p>
      {needsAccount && earnings.nextPayoutKobo > 0 && (
        <p className="mt-2 text-xs font-medium text-amber-600">
          Add your bank account below so we can pay you.
        </p>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-sd-line pt-4">
        <div>
          <p className="text-xs text-sd-ink-muted">Total revenue</p>
          <p className="mt-0.5 text-base font-semibold text-sd-ink">
            {nairaFromKobo(earnings.totalKobo)}
          </p>
          <p className="mt-0.5 text-[11px] text-sd-ink-faint">
            {earnings.totalOrders} order{earnings.totalOrders === 1 ? "" : "s"}, after fees
          </p>
        </div>
        <div>
          <p className="text-xs text-sd-ink-muted">Collected</p>
          <p className="mt-0.5 text-base font-semibold text-sd-ink">
            {nairaFromKobo(earnings.collectedKobo)}
          </p>
          <p className="mt-0.5 text-[11px] text-sd-ink-faint">Paid to your bank</p>
        </div>
      </div>
    </div>
  );
}

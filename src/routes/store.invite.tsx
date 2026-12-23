import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { DesktopPanel } from "@/components/store/DesktopPanel";
import { useActiveStore } from "@/hooks/use-own-store";
import { authedFetch } from "@/lib/authed-fetch";
import { nairaFromKobo } from "@/lib/order-format";
import {
  commissionFreeSalesKobo,
  inviteUrl,
  REFERRAL_CREDIT_KOBO,
  type ReferralSummary,
} from "@/lib/referrals";

// The seller's invite link, the commission credit it has earned them, and who
// they've invited (lib/referrals.ts).
export const Route = createFileRoute("/store/invite")({ component: InviteSellersPage });

const EACH = nairaFromKobo(REFERRAL_CREDIT_KOBO);

function InviteSellersPage() {
  const { store } = useActiveStore();
  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await authedFetch("/api/referrals");
      if (!res.ok) throw new Error(String(res.status));
      setSummary((await res.json()) as ReferralSummary);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const url = store ? inviteUrl(store.store_username) : null;

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast("Invite link copied");
    } catch {
      toast.error("Couldn't copy it. Press and hold the link instead.");
    }
  }

  function share() {
    if (!url) return;
    if (!navigator.share) return void copy();
    void navigator
      .share({ text: "Open your own online store on Oakmonte. It's free to start:", url })
      .catch(() => {});
  }

  return (
    <DesktopPanel>
      <div className="flex flex-col gap-6 px-4 py-6 font-normal md:px-0 md:pt-0">
        <div>
          <h1 className="text-lg font-semibold text-sd-ink">Invite sellers</h1>
          <p className="mt-1 text-sm leading-relaxed text-sd-ink-muted">
            When someone opens a store with your link and makes their first delivered sale, you get{" "}
            {EACH} of commission credit. That makes your next{" "}
            {nairaFromKobo(commissionFreeSalesKobo(REFERRAL_CREDIT_KOBO))} of sales commission-free.
          </p>
        </div>

        <section className="sd-step-card p-5">
          <p className="text-[13px] font-medium text-sd-ink-muted">Your invite link</p>
          <p className="mt-1 select-all break-all text-[15px] font-medium text-sd-ink">
            {url?.replace("https://", "") ?? "…"}
          </p>
          <div className="mt-4 flex gap-2.5">
            <button
              type="button"
              onClick={() => void copy()}
              disabled={!url}
              className="h-12 flex-1 rounded-full border border-sd-line bg-sd-surface text-[14px] font-semibold text-sd-ink oak-motion-control active:scale-[0.98] disabled:opacity-50"
            >
              Copy
            </button>
            <button
              type="button"
              onClick={share}
              disabled={!url}
              className="h-12 flex-[2] rounded-full bg-sd-accent text-[14px] font-semibold text-sd-on-accent oak-motion-control active:scale-[0.98] active:bg-sd-accent-pressed disabled:opacity-50"
            >
              Share
            </button>
          </div>
        </section>

        {failed ? (
          <div className="sd-step-card flex items-center justify-between gap-3 p-5">
            <p className="text-[14px] text-sd-ink">Couldn&apos;t load your invites.</p>
            <button
              type="button"
              onClick={() => void load()}
              className="h-10 rounded-full bg-sd-soft px-4 text-[13.5px] font-semibold text-sd-ink"
            >
              Try again
            </button>
          </div>
        ) : !summary ? (
          <div className="sd-skeleton h-32 rounded-2xl" />
        ) : (
          <>
            <section className="sd-step-card p-5">
              <p className="text-[13px] font-medium text-sd-ink-muted">Commission credit</p>
              <p className="mt-1 text-[28px] font-semibold leading-tight tabular-nums text-sd-ink">
                {nairaFromKobo(summary.balanceKobo)}
              </p>
              <p className="mt-1 text-[13px] leading-snug text-sd-ink-muted">
                {summary.balanceKobo > 0
                  ? `Covers our commission on your next ${nairaFromKobo(commissionFreeSalesKobo(summary.balanceKobo))} of sales, in any of your stores. It's used automatically.`
                  : summary.earnedKobo > 0
                    ? `You've used all ${nairaFromKobo(summary.earnedKobo)} you earned.`
                    : "Nothing yet. It's used automatically as soon as you earn some."}{" "}
                It can&apos;t be withdrawn as cash.
              </p>
            </section>

            <section>
              <h2 className="text-[15px] font-semibold text-sd-ink">
                {summary.invited.length > 0
                  ? `Invited (${summary.invited.length})`
                  : "Nobody has joined with your link yet"}
              </h2>
              {summary.invited.length > 0 && (
                <ul className="mt-2 divide-y divide-sd-line">
                  {summary.invited.map((i) => (
                    <li key={i.joinedAt} className="flex items-center justify-between gap-3 py-3.5">
                      <span className="min-w-0 truncate text-[15px] text-sd-ink">
                        {i.storeName ?? "Setting up"}
                      </span>
                      <span
                        className={`shrink-0 text-[13px] ${i.earned ? "font-semibold text-sd-ink" : "text-sd-ink-muted"}`}
                      >
                        {i.earned ? `+${EACH}` : "Waiting for first sale"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </DesktopPanel>
  );
}

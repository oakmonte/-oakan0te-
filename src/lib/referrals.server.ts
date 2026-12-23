import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { commissionKobo } from "@/lib/self-delivery";
import { REFERRAL_CREDIT_KOBO, type ReferralSummary } from "@/lib/referrals";

// Server side of seller invites (referrals.ts). The credit itself only moves
// inside database functions, which lock per person and act once per order, so a
// payout tried twice can't spend or earn twice.

/** How long after opening their first store someone can still say who invited
 *  them. The claim is sent as the store is made; this covers a retry. */
const CLAIM_WINDOW_MS = 60 * 60 * 1000;

export type ClaimResult = "claimed" | "already" | "not_new" | "no_inviter" | "self" | "error";

/** Records who invited a new seller. Once ever, only for someone new to
 *  selling here, and never yourself. */
export async function claimReferral(userId: string, storeUsername: string): Promise<ClaimResult> {
  const [inviter, own] = await Promise.all([
    supabaseAdmin
      .from("stores")
      .select("owner_id")
      .eq("store_username", storeUsername)
      .maybeSingle(),
    supabaseAdmin
      .from("stores")
      .select("created_at")
      .eq("owner_id", userId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);
  if (inviter.error || own.error) {
    console.error("referral claim: lookup failed", inviter.error ?? own.error);
    return "error";
  }
  if (!inviter.data) return "no_inviter";
  if (inviter.data.owner_id === userId) return "self";
  const first = own.data?.created_at ? new Date(own.data.created_at).getTime() : null;
  if (first !== null && Date.now() - first > CLAIM_WINDOW_MS) return "not_new";

  const { error } = await supabaseAdmin
    .from("referrals")
    .insert({ referred_user_id: userId, referrer_user_id: inviter.data.owner_id });
  if (!error) return "claimed";
  if (error.code === "23505") return "already";
  console.error("referral claim failed", error);
  return "error";
}

export async function referralSummary(userId: string): Promise<ReferralSummary> {
  const [invited, credits] = await Promise.all([
    supabaseAdmin
      .from("referrals")
      .select("referred_user_id, created_at, earned_at")
      .eq("referrer_user_id", userId)
      .order("created_at", { ascending: false })
      .limit(200),
    supabaseAdmin
      .from("commission_credits")
      .select("amount_kobo")
      .eq("user_id", userId)
      .limit(20_000),
  ]);
  if (invited.error) throw invited.error;
  if (credits.error) throw credits.error;

  const names = new Map<string, string>();
  if (invited.data.length > 0) {
    const { data: stores } = await supabaseAdmin
      .from("stores")
      .select("owner_id, brand_name")
      .in(
        "owner_id",
        invited.data.map((r) => r.referred_user_id),
      )
      .order("created_at", { ascending: true });
    // Their first store: the one they were invited to open.
    for (const s of stores ?? []) {
      if (!names.has(s.owner_id)) names.set(s.owner_id, s.brand_name);
    }
  }
  const amounts = credits.data.map((c) => c.amount_kobo);
  return {
    balanceKobo: amounts.reduce((sum, n) => sum + n, 0),
    earnedKobo: amounts.reduce((sum, n) => sum + Math.max(n, 0), 0),
    invited: invited.data.map((r) => ({
      storeName: names.get(r.referred_user_id) ?? null,
      joinedAt: r.created_at,
      earned: !!r.earned_at,
    })),
  };
}

/** Puts the seller's credit towards one order's commission, and says how much
 *  it covered. A failure covers nothing: the payout still goes out, and the
 *  credit stays theirs for the next sale. */
export async function spendCredit(orderId: string, itemsKobo: number): Promise<number> {
  const { data, error } = await supabaseAdmin.rpc("spend_commission_credit", {
    p_order: orderId,
    p_commission_kobo: commissionKobo(itemsKobo),
  });
  if (error) {
    console.error("commission credit: couldn't be used", orderId, error);
    return 0;
  }
  return data ?? 0;
}

/** The payout didn't go ahead: the credit goes back. */
export async function returnCredit(orderId: string): Promise<void> {
  const { error } = await supabaseAdmin.rpc("return_commission_credit", { p_order: orderId });
  if (error) console.error("commission credit: couldn't be returned", orderId, error);
}

/** A sale was paid out: credits whoever invited this seller, the first time. */
export async function awardReferral(orderId: string): Promise<void> {
  const { error } = await supabaseAdmin.rpc("award_referral", {
    p_order: orderId,
    p_amount_kobo: REFERRAL_CREDIT_KOBO,
  });
  if (error) console.error("referral: couldn't be credited", orderId, error);
}

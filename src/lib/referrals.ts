import { COMMISSION_RATE } from "@/lib/pricing-fees";
import { recall, remember } from "@/lib/remembered";

// Sellers invite sellers (Diadem, 2026-12-23). A seller shares their invite
// link; whoever opens a store through it is theirs, and when that store's first
// order is delivered and paid out the inviter earns commission credit. Oakmonte
// then takes its commission on the inviter's own sales out of the credit until
// it runs out. Credit is never cash. The money side is in the database
// (20261223150000_seller_referrals.sql) and referrals.server.ts.

/** What one successful invite earns: ₦1,500. */
export const REFERRAL_CREDIT_KOBO = 150_000;

/** The sales that credit makes commission-free, in kobo (₦50,000). */
export function commissionFreeSalesKobo(creditKobo: number): number {
  return Math.round(creditKobo / COMMISSION_RATE);
}

/** Always the main site, wherever it's copied from (the test site, the app). */
export function inviteUrl(storeUsername: string): string {
  return `https://oakmonte.store/invite/${encodeURIComponent(storeUsername)}`;
}

export type Invited = {
  /** Their store's name; null until they've opened one that's still there. */
  storeName: string | null;
  joinedAt: string;
  earned: boolean;
};

export type ReferralSummary = {
  balanceKobo: number;
  /** Earned from every invite so far, spent or not. */
  earnedKobo: number;
  invited: Invited[];
};

// Who invited this visitor, kept from the invite page until they open a store
// (sign-up in between leaves the page, and may take a day or two).
const KEY = "invited-by";
const KEPT_FOR_MS = 60 * 24 * 60 * 60 * 1000;

export function rememberInviter(storeUsername: string) {
  remember(KEY, { store: storeUsername, at: Date.now() });
}

export function rememberedInviter(now = Date.now()): string | null {
  const saved = recall<{ store?: unknown; at?: unknown }>(KEY);
  if (typeof saved?.store !== "string" || typeof saved.at !== "number") return null;
  return now - saved.at < KEPT_FOR_MS ? saved.store : null;
}

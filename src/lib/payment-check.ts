// Whether a payment Paystack reports can settle the order it names. Pure, so
// every case is tested (payment-check.test.ts).

export type PaymentFacts = {
  /** What Paystack took, in kobo. With "pass charges to the customer" on, this
   *  includes Paystack's fee... */
  amountKobo: number;
  /** ...and this is what we asked for, which is what has to match. */
  requestedKobo?: number | null;
  currency: string;
  /** "live" or "test", from the transaction. */
  domain?: string | null;
};

export type PaymentVerdict = "ok" | "mismatch" | "wrong_mode";

/** A live key only settles live payments, and a test key only test ones: the
 *  test deployment shares the production database, so a test-card payment
 *  must never mark a real order paid. An unknown mode (older payloads) is
 *  let through on the amount alone. */
export function checkPayment(
  facts: PaymentFacts,
  expectedKobo: number,
  secretKey: string,
): PaymentVerdict {
  const live = secretKey.startsWith("sk_live_");
  const domain = (facts.domain ?? "").toLowerCase();
  if (domain && domain !== (live ? "live" : "test")) return "wrong_mode";
  if (facts.currency !== "NGN") return "mismatch";
  const asked =
    typeof facts.requestedKobo === "number" && Number.isFinite(facts.requestedKobo)
      ? facts.requestedKobo
      : facts.amountKobo;
  // Paid at least what was asked for. The fee-inclusive amount can only be
  // higher than the request, never lower.
  if (asked !== expectedKobo || facts.amountKobo < expectedKobo) return "mismatch";
  return "ok";
}

// Booking a courier days after checkout can find the checkout quote expired:
// Shipbubble refuses its request_token. The ship route then asks for a fresh
// quote and picks a courier with this. Pure, so each case is tested
// (rebook-courier.test.ts).

export type QuotedCourier = {
  courierId: string;
  serviceCode: string;
  name: string;
  /** Naira, the buyer's whole delivery charge (seller's own part included). */
  price: number;
};

/** The courier to book with a fresh quote, within what the buyer paid for
 *  delivery (`paidKobo`), never more -- Oakmonte's wallet would make up the
 *  difference. The buyer's own pick when it's still offered and affordable,
 *  otherwise the cheapest that is. Null when none fits. */
export function pickRebookCourier(
  couriers: QuotedCourier[],
  original: { serviceCode: string | null; courierId: string | null },
  paidKobo: number,
): QuotedCourier | null {
  const fits = (c: QuotedCourier) =>
    Number.isFinite(c.price) && c.price > 0 && Math.round(c.price * 100) <= paidKobo;
  const same = couriers.find(
    (c) => c.serviceCode === original.serviceCode && c.courierId === original.courierId,
  );
  if (same && fits(same)) return same;
  const affordable = couriers.filter(fits).sort((a, b) => a.price - b.price);
  return affordable[0] ?? null;
}

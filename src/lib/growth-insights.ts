// Store -> Growth: what's selling, what's stuck, and what to do next, worked out
// from the store's own orders, catalogue, posts and offers. Pure, so it can be
// tested without a database; api.store.growth.ts loads the rows and calls
// buildGrowth().
//
// Two kinds of money, on purpose:
//  - Period "Sales" is what the SELLER receives after fees (sellerPayoutKobo),
//    the same figure as the dashboard's Total sales, so the two pages agree.
//  - A product's sales are what buyers paid for that piece (unit price x
//    quantity), because fees and delivery belong to an order, not a piece.
//
// Counted orders: paid, shipped, delivered (SALE_STATUSES) -- money that came
// in and stayed. Days are Lagos days (UTC+1), like the sales chart.

import { stockCeiling } from "./order-lines";
import { lagosDate } from "./sales-summary";
import { sellerPayoutKobo } from "./self-delivery";

export const DAY_MS = 86_400_000;
export const PERIOD_DAYS = [7, 30, 90] as const;
export type PeriodDays = (typeof PERIOD_DAYS)[number];

/** A size or colour with this many or fewer left is running low. */
export const LOW_STOCK_AT = 3;
/** A piece listed at least this long with no sale in NOT_SELLING_DAYS is "not
 *  selling". Younger than this and it simply hasn't had a chance yet. */
export const NOT_SELLING_MIN_AGE_DAYS = 14;
export const NOT_SELLING_DAYS = 30;
/** An unpaid order this old has been left: younger, the buyer may still be
 *  on Paystack's page or waiting on a bank transfer. */
export const LEFT_AFTER_MS = 60 * 60 * 1000;

// --- Inputs (rows as api.store.growth.ts loads them) ---------------------------

export type GrowthOrderItem = {
  product_id: string | null;
  title: string;
  image_url: string | null;
  unit_price_kobo: number;
  quantity: number;
};

export type GrowthOrder = {
  id: string;
  created_at: string;
  items_total_kobo: number;
  delivery_fee_kobo: number;
  delivery_method: string | null;
  /** The seller's own-delivery part of a mixed order (product-delivery.ts). */
  seller_delivery_kobo?: number | null;
  /** Commission their invite credit covered (referrals.ts). */
  commission_credit_kobo?: number | null;
  buyer_id: string | null;
  guest_email: string | null;
  items: GrowthOrderItem[];
};

/** Every paid order the store has ever had, only what's needed to tell a
 *  returning buyer from a new one. */
export type BuyerHistoryRow = {
  created_at: string;
  buyer_id: string | null;
  guest_email: string | null;
};

export type GrowthVariant = {
  id: string;
  price: number | null;
  main_image_url: string | null;
  stock_qty: number | null;
  continue_selling_out_of_stock: boolean;
  option1_value: string | null;
  option2_value: string | null;
  option3_value: string | null;
};

export type GrowthProduct = {
  id: string;
  title: string | null;
  status: string;
  created_at: string;
  variants: GrowthVariant[];
};

/** An order the buyer filled in and tapped Pay on, but never paid
 *  (awaiting_payment). Name and phone are what they typed at checkout; the
 *  phone is in +234... form when it parses. */
export type UnpaidOrder = {
  id: string;
  created_at: string;
  items_total_kobo: number;
  buyer_id: string | null;
  guest_email: string | null;
  name: string;
  phone: string | null;
  items: GrowthOrderItem[];
};

/** A published post and the products it links (post_product_tags). */
export type GrowthPost = { created_at: string; productIds: string[] };

export type GrowthInput = {
  /** Paid orders of the last 2 x 90 days, with their lines. */
  orders: GrowthOrder[];
  /** Every paid order ever (identity + time only). */
  history: BuyerHistoryRow[];
  products: GrowthProduct[];
  posts: GrowthPost[];
  pendingOffers: number;
  /** Unpaid orders of the last 2 x 90 days, the seller's own excluded. */
  unpaid?: UnpaidOrder[];
  /** A load hit its ceiling: the numbers are a floor, and the page says so. */
  truncated: boolean;
  now: Date;
};

// --- Output (what the page renders) --------------------------------------------

export type Totals = {
  salesKobo: number;
  orders: number;
  units: number;
  buyers: number;
  returningBuyers: number;
};

export type ProductSales = {
  /** The product, or null when it has since been deleted. */
  productId: string | null;
  title: string;
  imageUrl: string | null;
  units: number;
  salesKobo: number;
};

export type VideoSales = {
  /** What buyers paid for pieces a published video had linked by then. */
  linkedKobo: number;
  /** What buyers paid for every piece in the period. */
  allKobo: number;
  /** Orders with at least one such piece. */
  orders: number;
};

/** One person who got as far as tapping Pay and left, shown by their latest
 *  try. */
export type CheckoutLeaver = {
  /** The latest try, which the seller can open in Orders. */
  orderId: string;
  name: string;
  phone: string | null;
  at: string;
  /** Times they tapped Pay in the period. More than one usually means the
   *  payment itself gave them trouble. */
  tries: number;
  itemsKobo: number;
  items: { productId: string | null; title: string; imageUrl: string | null; quantity: number }[];
};

export type LeftPiece = {
  productId: string | null;
  title: string;
  imageUrl: string | null;
  /** People who left it at checkout. */
  people: number;
  /** What it would have come to (their latest try's price x quantity). */
  kobo: number;
};

export type LeftAtCheckout = {
  people: number;
  /** What was in their bags (pieces only, no delivery). */
  kobo: number;
  /** Left once, then came back and paid for an order later. Not in `people`. */
  cameBack: number;
  leavers: List<CheckoutLeaver>;
  pieces: List<LeftPiece>;
};

export type PeriodStats = {
  days: PeriodDays;
  current: Totals;
  previous: Totals;
  bestSellers: ProductSales[];
  fromVideos: VideoSales;
  leftAtCheckout: LeftAtCheckout;
};

export type ProductRef = { productId: string; title: string; imageUrl: string | null };

export type LowStockRow = ProductRef & {
  variantId: string;
  variantLabel: string | null;
  left: number;
};

export type NotSellingRow = ProductRef & { listedDaysAgo: number };

export type CantBuyReason = "price" | "photo" | "sold-out";
export type CantBuyRow = ProductRef & { reasons: CantBuyReason[] };

export type List<T> = { rows: T[]; total: number };

export type GrowthData = {
  /** Any paid order ever. Without one, the page leads with what to fix. */
  hasSales: boolean;
  activeProducts: number;
  periods: Record<PeriodDays, PeriodStats>;
  lowStock: List<LowStockRow>;
  notSelling: List<NotSellingRow>;
  cantBuy: List<CantBuyRow>;
  notInVideo: List<ProductRef>;
  pendingOffers: number;
  truncated: boolean;
};

/** People who opened the store's website, per period and the one before
 *  (PostHog; lib/posthog-query.server.ts). */
export type Visitors = Record<PeriodDays, { current: number; previous: number }>;

/** People who opened the store's checkout, and how many of them left before
 *  tapping Pay (PostHog; lib/posthog-query.server.ts). */
export type CheckoutCounts = Record<PeriodDays, { opened: number; leftBeforePay: number }>;

/** What /api/store/growth answers: visitors and checkout are null when
 *  PostHog isn't set up or didn't answer in time, and the page leaves them
 *  out. */
export type GrowthResponse = GrowthData & {
  visitors: Visitors | null;
  checkout: CheckoutCounts | null;
};

// --- Helpers -----------------------------------------------------------------------

const ms = (iso: string) => new Date(iso).getTime();

/** Start of today in Lagos, as a UTC instant. */
export function lagosMidnight(now: Date): number {
  return ms(`${lagosDate(now)}T00:00:00Z`) - 60 * 60 * 1000;
}

/** The last `days` Lagos days including today, and the same length before. */
export function periodWindows(days: number, now: Date) {
  const start = lagosMidnight(now) - (days - 1) * DAY_MS;
  return {
    current: { start, end: now.getTime() + 1 },
    previous: { start: start - days * DAY_MS, end: start },
  };
}

/** Who bought: their account, else the email they checked out with. Anonymous
 *  buyers have accounts too (and a claim moves their orders to the real one). */
export function buyerKey(o: {
  buyer_id: string | null;
  guest_email: string | null;
}): string | null {
  if (o.buyer_id) return `account:${o.buyer_id}`;
  const email = o.guest_email?.trim().toLowerCase();
  return email ? `email:${email}` : null;
}

const titleOf = (p: { title: string | null }) => p.title?.trim() || "Untitled piece";

const productImage = (p: GrowthProduct) =>
  p.variants.find((v) => v.main_image_url?.trim())?.main_image_url ?? null;

const variantLabel = (v: GrowthVariant) =>
  [v.option1_value, v.option2_value, v.option3_value].filter(Boolean).join(" / ") || null;

const ref = (p: GrowthProduct): ProductRef => ({
  productId: p.id,
  title: titleOf(p),
  imageUrl: productImage(p),
});

/** Units a variant can still sell; null = no limit (sells past zero). The
 *  checkout's own rule (stockCeiling): no count and no oversell means none. */
const canSell = (v: GrowthVariant) => {
  const ceiling = stockCeiling(v);
  return ceiling === null || ceiling > 0;
};

const priced = (v: GrowthVariant) => v.price != null && v.price > 0;

/** A buyer can actually check out some version of this piece right now. */
export function isBuyable(p: GrowthProduct): boolean {
  return p.status === "active" && p.variants.some((v) => priced(v) && canSell(v));
}

const take = <T>(rows: T[], limit: number): List<T> => ({
  rows: rows.slice(0, limit),
  total: rows.length,
});

// --- Period numbers ------------------------------------------------------------------

function totals(
  orders: GrowthOrder[],
  window: { start: number; end: number },
  firstOrderAt: Map<string, number>,
): Totals {
  const t: Totals = { salesKobo: 0, orders: 0, units: 0, buyers: 0, returningBuyers: 0 };
  const firstInWindow = new Map<string, number>();
  for (const o of orders) {
    const at = ms(o.created_at);
    if (at < window.start || at >= window.end) continue;
    t.orders += 1;
    t.salesKobo += sellerPayoutKobo({
      itemsKobo: o.items_total_kobo,
      deliveryKobo: o.delivery_fee_kobo,
      deliveryMethod: o.delivery_method,
      sellerDeliveryKobo: o.seller_delivery_kobo,
      commissionCreditKobo: o.commission_credit_kobo,
    });
    for (const it of o.items) t.units += it.quantity;
    const key = buyerKey(o);
    if (key) {
      const prev = firstInWindow.get(key);
      if (prev === undefined || at < prev) firstInWindow.set(key, at);
    }
  }
  t.buyers = firstInWindow.size;
  // Returning: they had bought from this store before their first order here.
  for (const [key, at] of firstInWindow) {
    const first = firstOrderAt.get(key);
    if (first !== undefined && first < at) t.returningBuyers += 1;
  }
  return t;
}

/** Units and buyer-paid sales per piece. Title and picture come from the
 *  newest sale -- the snapshot closest to how the piece looks now. */
export function productSales(
  orders: GrowthOrder[],
  window: { start: number; end: number },
): ProductSales[] {
  const map = new Map<string, ProductSales & { latest: number }>();
  for (const o of orders) {
    const at = ms(o.created_at);
    if (at < window.start || at >= window.end) continue;
    for (const it of o.items) {
      const key = it.product_id ?? `title:${it.title}`;
      let row = map.get(key);
      if (!row) {
        row = {
          productId: it.product_id,
          title: it.title,
          imageUrl: it.image_url,
          units: 0,
          salesKobo: 0,
          latest: at,
        };
        map.set(key, row);
      }
      row.units += it.quantity;
      row.salesKobo += it.unit_price_kobo * it.quantity;
      if (at >= row.latest) {
        row.latest = at;
        row.title = it.title;
        row.imageUrl = it.image_url ?? row.imageUrl;
      }
    }
  }
  return [...map.values()]
    .map(({ latest: _latest, ...row }) => row)
    .sort(
      (a, b) => b.units - a.units || b.salesKobo - a.salesKobo || a.title.localeCompare(b.title),
    );
}

/** Sales of pieces a published video had already linked when the order came
 *  in. A signal, not proof: nothing records which video a buyer came from. */
export function videoSales(
  orders: GrowthOrder[],
  posts: GrowthPost[],
  window: { start: number; end: number },
): VideoSales {
  const linkedSince = new Map<string, number>();
  for (const post of posts) {
    const at = ms(post.created_at);
    for (const id of post.productIds) {
      const prev = linkedSince.get(id);
      if (prev === undefined || at < prev) linkedSince.set(id, at);
    }
  }
  const out: VideoSales = { linkedKobo: 0, allKobo: 0, orders: 0 };
  for (const o of orders) {
    const at = ms(o.created_at);
    if (at < window.start || at >= window.end) continue;
    let linked = false;
    for (const it of o.items) {
      const kobo = it.unit_price_kobo * it.quantity;
      out.allKobo += kobo;
      const since = it.product_id ? linkedSince.get(it.product_id) : undefined;
      if (since !== undefined && since <= at) {
        out.linkedKobo += kobo;
        linked = true;
      }
    }
    if (linked) out.orders += 1;
  }
  return out;
}

/** People who filled in checkout and tapped Pay but never paid, and the pieces
 *  they left. One person's tries are one row (same phone, account or email).
 *  Someone who paid for an order after their latest try came back: counted
 *  apart, not listed. */
export function leftAtCheckout(
  unpaid: UnpaidOrder[],
  history: BuyerHistoryRow[],
  window: { start: number; end: number },
  now: Date,
): LeftAtCheckout {
  const lastPaidAt = new Map<string, number>();
  for (const h of history) {
    const key = buyerKey(h);
    if (!key) continue;
    const at = ms(h.created_at);
    if (at > (lastPaidAt.get(key) ?? -Infinity)) lastPaidAt.set(key, at);
  }

  const cutoff = now.getTime() - LEFT_AFTER_MS;
  type Group = { tries: UnpaidOrder[]; keys: Set<string> };
  const groups: Group[] = [];
  const byKey = new Map<string, Group>();
  for (const o of unpaid) {
    const at = ms(o.created_at);
    if (at < window.start || at >= window.end || at > cutoff) continue;
    const phone = o.phone?.replace(/\D/g, "");
    const keys = [phone ? `phone:${phone}` : null, buyerKey(o)].filter(
      (k): k is string => k !== null,
    );
    let group = keys.map((k) => byKey.get(k)).find(Boolean);
    if (!group) {
      group = { tries: [], keys: new Set() };
      groups.push(group);
    }
    group.tries.push(o);
    for (const k of keys) {
      group.keys.add(k);
      byKey.set(k, group);
    }
  }

  const out: LeftAtCheckout = {
    people: 0,
    kobo: 0,
    cameBack: 0,
    leavers: { rows: [], total: 0 },
    pieces: { rows: [], total: 0 },
  };
  const leavers: CheckoutLeaver[] = [];
  const pieces = new Map<string, LeftPiece & { latest: number }>();
  for (const g of groups) {
    const latest = g.tries.reduce((a, b) => (ms(b.created_at) > ms(a.created_at) ? b : a));
    const latestAt = ms(latest.created_at);
    const paidLater = [...g.keys].some((k) => (lastPaidAt.get(k) ?? -Infinity) > latestAt);
    if (paidLater) {
      out.cameBack += 1;
      continue;
    }
    out.people += 1;
    out.kobo += latest.items_total_kobo;
    leavers.push({
      orderId: latest.id,
      name: latest.name.trim() || "A buyer",
      phone: latest.phone,
      at: latest.created_at,
      tries: g.tries.length,
      itemsKobo: latest.items_total_kobo,
      items: latest.items.map((it) => ({
        productId: it.product_id,
        title: it.title,
        imageUrl: it.image_url,
        quantity: it.quantity,
      })),
    });
    // Each piece once per person, priced as they last saw it.
    const seen = new Set<string>();
    for (const o of g.tries) {
      const at = ms(o.created_at);
      for (const it of o.items) {
        const key = it.product_id ?? `title:${it.title}`;
        let row = pieces.get(key);
        if (!row) {
          row = {
            productId: it.product_id,
            title: it.title,
            imageUrl: it.image_url,
            people: 0,
            kobo: 0,
            latest: -Infinity,
          };
          pieces.set(key, row);
        }
        if (!seen.has(key)) {
          seen.add(key);
          row.people += 1;
        }
        if (o === latest) row.kobo += it.unit_price_kobo * it.quantity;
        if (at >= row.latest) {
          row.latest = at;
          row.title = it.title;
          row.imageUrl = it.image_url ?? row.imageUrl;
        }
      }
    }
  }
  out.leavers = take(
    leavers.sort((a, b) => ms(b.at) - ms(a.at)),
    10,
  );
  out.pieces = take(
    [...pieces.values()]
      .map(({ latest: _latest, ...row }) => row)
      .sort((a, b) => b.people - a.people || b.kobo - a.kobo || a.title.localeCompare(b.title)),
    8,
  );
  return out;
}

// --- Catalogue checks -----------------------------------------------------------------

/** Sizes/colours of live pieces about to run out, or already out while the
 *  piece's other versions still sell. A piece that's out altogether is in
 *  cantBuy instead, so it isn't listed twice. */
export function lowStock(products: GrowthProduct[]): LowStockRow[] {
  const rows: LowStockRow[] = [];
  for (const p of products) {
    if (p.status !== "active" || !isBuyable(p)) continue;
    for (const v of p.variants) {
      const ceiling = stockCeiling(v);
      if (ceiling === null || ceiling > LOW_STOCK_AT) continue;
      rows.push({
        ...ref(p),
        imageUrl: v.main_image_url?.trim() ? v.main_image_url : productImage(p),
        variantId: v.id,
        variantLabel: variantLabel(v),
        left: ceiling,
      });
    }
  }
  return rows.sort((a, b) => a.left - b.left || a.title.localeCompare(b.title));
}

/** Live pieces that buyers can't check out: no price, no photo, or every
 *  version sold out. Drafts are the seller's own business. */
export function cantBuy(products: GrowthProduct[]): CantBuyRow[] {
  const rows: CantBuyRow[] = [];
  for (const p of products) {
    if (p.status !== "active") continue;
    const reasons: CantBuyReason[] = [];
    if (p.variants.length === 0 || !p.variants.some(priced)) reasons.push("price");
    if (!productImage(p)) reasons.push("photo");
    if (p.variants.length > 0 && !p.variants.some(canSell)) reasons.push("sold-out");
    if (reasons.length) rows.push({ ...ref(p), reasons });
  }
  return rows;
}

/** Buyable pieces listed a while ago with no sale in NOT_SELLING_DAYS,
 *  longest-listed first. */
export function notSelling(
  products: GrowthProduct[],
  orders: GrowthOrder[],
  now: Date,
): NotSellingRow[] {
  const since = now.getTime() - NOT_SELLING_DAYS * DAY_MS;
  const sold = new Set<string>();
  for (const o of orders) {
    if (ms(o.created_at) < since) continue;
    for (const it of o.items) if (it.product_id) sold.add(it.product_id);
  }
  const rows: NotSellingRow[] = [];
  for (const p of products) {
    if (!isBuyable(p) || sold.has(p.id)) continue;
    const age = Math.floor((now.getTime() - ms(p.created_at)) / DAY_MS);
    if (age < NOT_SELLING_MIN_AGE_DAYS) continue;
    rows.push({ ...ref(p), listedDaysAgo: age });
  }
  return rows.sort((a, b) => b.listedDaysAgo - a.listedDaysAgo);
}

/** Buyable pieces no published video links: the feed is how buyers find them. */
export function notInVideo(products: GrowthProduct[], posts: GrowthPost[]): ProductRef[] {
  const linked = new Set(posts.flatMap((p) => p.productIds));
  return products.filter((p) => isBuyable(p) && !linked.has(p.id)).map(ref);
}

// --- Everything -------------------------------------------------------------------------

export function buildGrowth(input: GrowthInput): GrowthData {
  const { orders, history, products, posts, now } = input;

  const firstOrderAt = new Map<string, number>();
  for (const h of history) {
    const key = buyerKey(h);
    if (!key) continue;
    const at = ms(h.created_at);
    const prev = firstOrderAt.get(key);
    if (prev === undefined || at < prev) firstOrderAt.set(key, at);
  }

  const periods = {} as Record<PeriodDays, PeriodStats>;
  for (const days of PERIOD_DAYS) {
    const w = periodWindows(days, now);
    periods[days] = {
      days,
      current: totals(orders, w.current, firstOrderAt),
      previous: totals(orders, w.previous, firstOrderAt),
      bestSellers: productSales(orders, w.current).slice(0, 5),
      fromVideos: videoSales(orders, posts, w.current),
      leftAtCheckout: leftAtCheckout(input.unpaid ?? [], history, w.current, now),
    };
  }

  return {
    hasSales: history.length > 0 || orders.length > 0,
    activeProducts: products.filter((p) => p.status === "active").length,
    periods,
    lowStock: take(lowStock(products), 12),
    notSelling: take(notSelling(products, orders, now), 8),
    cantBuy: take(cantBuy(products), 12),
    notInVideo: take(notInVideo(products, posts), 8),
    pendingOffers: input.pendingOffers,
    truncated: input.truncated,
  };
}

/** Change against the period before, as a whole percent; null when there was
 *  nothing before to compare with. */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

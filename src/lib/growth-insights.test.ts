import { describe, expect, test } from "bun:test";
import {
  buildGrowth,
  buyerKey,
  cantBuy,
  isBuyable,
  leftAtCheckout,
  lowStock,
  notInVideo,
  notSelling,
  percentChange,
  periodWindows,
  productSales,
  videoSales,
  type GrowthOrder,
  type GrowthProduct,
  type GrowthVariant,
  type UnpaidOrder,
} from "./growth-insights";

// 2026-12-07 12:00 Lagos (11:00 UTC).
const NOW = new Date("2026-12-07T11:00:00Z");
const daysAgo = (d: number, hourUtc = 11) =>
  new Date(Date.UTC(2026, 11, 7 - d, hourUtc)).toISOString();

const variant = (over: Partial<GrowthVariant> = {}): GrowthVariant => ({
  id: over.id ?? "v1",
  price: 10_000,
  main_image_url: "https://cdn/x.jpg",
  stock_qty: 10,
  continue_selling_out_of_stock: false,
  option1_value: null,
  option2_value: null,
  option3_value: null,
  ...over,
});

const product = (over: Partial<GrowthProduct> = {}): GrowthProduct => ({
  id: over.id ?? "p1",
  title: "Linen shirt",
  status: "active",
  created_at: daysAgo(60),
  variants: [variant()],
  ...over,
});

let seq = 0;
const order = (over: Partial<GrowthOrder> = {}): GrowthOrder => ({
  id: `o${++seq}`,
  created_at: daysAgo(1),
  items_total_kobo: 1_000_000,
  delivery_fee_kobo: 0,
  delivery_method: "courier",
  buyer_id: "b1",
  guest_email: null,
  items: [
    {
      product_id: "p1",
      title: "Linen shirt",
      image_url: null,
      unit_price_kobo: 1_000_000,
      quantity: 1,
    },
  ],
  ...over,
});

describe("periodWindows", () => {
  test("7 days runs from Lagos midnight six days ago to now", () => {
    const w = periodWindows(7, NOW);
    // Lagos midnight of 1 Dec = 30 Nov 23:00 UTC.
    expect(new Date(w.current.start).toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(w.previous.end).toBe(w.current.start);
    expect(w.current.start - w.previous.start).toBe(7 * 86_400_000);
  });

  test("an order just after Lagos midnight belongs to that Lagos day", () => {
    const w = periodWindows(1, NOW);
    // 7 Dec 00:30 Lagos = 6 Dec 23:30 UTC: today in Lagos.
    expect(Date.parse("2026-12-06T23:30:00Z")).toBeGreaterThanOrEqual(w.current.start);
    expect(Date.parse("2026-12-06T22:30:00Z")).toBeLessThan(w.current.start);
  });
});

describe("buyerKey", () => {
  test("account first, then a normalised email, else nobody", () => {
    expect(buyerKey({ buyer_id: "u", guest_email: "A@b.co" })).toBe("account:u");
    expect(buyerKey({ buyer_id: null, guest_email: " A@B.co " })).toBe("email:a@b.co");
    expect(buyerKey({ buyer_id: null, guest_email: null })).toBeNull();
  });
});

describe("period totals", () => {
  test("sales are what the seller receives, like the dashboard", () => {
    const g = buildGrowth({
      orders: [order({ items_total_kobo: 1_000_000 })],
      history: [{ created_at: daysAgo(1), buyer_id: "b1", guest_email: null }],
      products: [product()],
      posts: [],
      pendingOffers: 0,
      truncated: false,
      now: NOW,
    });
    // ₦10,000 less 4.5% = ₦9,550.
    expect(g.periods[7].current.salesKobo).toBe(955_000);
    expect(g.periods[7].current.orders).toBe(1);
    expect(g.periods[7].current.units).toBe(1);
  });

  test("current and previous periods don't overlap", () => {
    const orders = [order({ created_at: daysAgo(2) }), order({ created_at: daysAgo(10) })];
    const g = buildGrowth({
      orders,
      history: orders,
      products: [product()],
      posts: [],
      pendingOffers: 0,
      truncated: false,
      now: NOW,
    });
    expect(g.periods[7].current.orders).toBe(1);
    expect(g.periods[7].previous.orders).toBe(1);
    expect(g.periods[30].current.orders).toBe(2);
  });

  test("a returning buyer had bought before their first order in the period", () => {
    const orders = [
      order({ buyer_id: "old", created_at: daysAgo(1) }),
      order({ buyer_id: "new", created_at: daysAgo(2) }),
      order({ buyer_id: "new", created_at: daysAgo(1) }),
    ];
    const history = [{ created_at: daysAgo(100), buyer_id: "old", guest_email: null }, ...orders];
    const g = buildGrowth({
      orders,
      history,
      products: [product()],
      posts: [],
      pendingOffers: 0,
      truncated: false,
      now: NOW,
    });
    // "new" bought twice this week but nothing before it: not returning.
    expect(g.periods[7].current.buyers).toBe(2);
    expect(g.periods[7].current.returningBuyers).toBe(1);
  });

  test("no orders ever: hasSales is false", () => {
    const g = buildGrowth({
      orders: [],
      history: [],
      products: [product()],
      posts: [],
      pendingOffers: 2,
      truncated: false,
      now: NOW,
    });
    expect(g.hasSales).toBe(false);
    expect(g.pendingOffers).toBe(2);
  });
});

describe("productSales", () => {
  test("ranks by units, then sales; a deleted product keeps its title", () => {
    const w = periodWindows(30, NOW).current;
    const rows = productSales(
      [
        order({
          items: [
            { product_id: "a", title: "A", image_url: null, unit_price_kobo: 500, quantity: 2 },
            {
              product_id: null,
              title: "Gone",
              image_url: null,
              unit_price_kobo: 9_000,
              quantity: 1,
            },
          ],
        }),
        order({
          items: [
            { product_id: "b", title: "B", image_url: null, unit_price_kobo: 100, quantity: 2 },
          ],
        }),
      ],
      w,
    );
    expect(rows.map((r) => r.title)).toEqual(["A", "B", "Gone"]);
    expect(rows[0]).toMatchObject({ units: 2, salesKobo: 1_000 });
    expect(rows[2].productId).toBeNull();
  });

  test("takes the newest sale's title and picture", () => {
    const w = periodWindows(30, NOW).current;
    const rows = productSales(
      [
        order({
          created_at: daysAgo(5),
          items: [
            {
              product_id: "a",
              title: "Old name",
              image_url: "old",
              unit_price_kobo: 1,
              quantity: 1,
            },
          ],
        }),
        order({
          created_at: daysAgo(1),
          items: [
            {
              product_id: "a",
              title: "New name",
              image_url: "new",
              unit_price_kobo: 1,
              quantity: 1,
            },
          ],
        }),
      ],
      w,
    );
    expect(rows[0]).toMatchObject({ title: "New name", imageUrl: "new", units: 2 });
  });
});

describe("videoSales", () => {
  const w = periodWindows(30, NOW).current;
  test("only counts a piece sold after a video linked it", () => {
    const out = videoSales(
      [
        order({ created_at: daysAgo(10) }), // before the post
        order({ created_at: daysAgo(2) }), // after
      ],
      [{ created_at: daysAgo(5), productIds: ["p1"] }],
      w,
    );
    expect(out.orders).toBe(1);
    expect(out.linkedKobo).toBe(1_000_000);
    expect(out.allKobo).toBe(2_000_000);
  });

  test("only the linked lines of a mixed basket count", () => {
    const out = videoSales(
      [
        order({
          items: [
            { product_id: "p1", title: "x", image_url: null, unit_price_kobo: 300, quantity: 1 },
            { product_id: "p2", title: "y", image_url: null, unit_price_kobo: 700, quantity: 1 },
          ],
        }),
      ],
      [
        { created_at: daysAgo(20), productIds: ["p1"] },
        { created_at: daysAgo(15), productIds: ["p1"] },
      ],
      w,
    );
    expect(out).toEqual({ linkedKobo: 300, allKobo: 1_000, orders: 1 });
  });
});

describe("catalogue checks", () => {
  test("buyable needs active, a price and stock (or selling past zero)", () => {
    expect(isBuyable(product())).toBe(true);
    expect(isBuyable(product({ status: "draft" }))).toBe(false);
    expect(isBuyable(product({ variants: [variant({ price: null })] }))).toBe(false);
    expect(isBuyable(product({ variants: [variant({ stock_qty: 0 })] }))).toBe(false);
    // No count entered and no oversell: checkout treats it as none left.
    expect(isBuyable(product({ variants: [variant({ stock_qty: null })] }))).toBe(false);
    expect(
      isBuyable(
        product({ variants: [variant({ stock_qty: 0, continue_selling_out_of_stock: true })] }),
      ),
    ).toBe(true);
  });

  test("low stock lists running-low and sold-out sizes of pieces still selling", () => {
    const rows = lowStock([
      product({
        variants: [
          variant({ id: "s", option1_value: "S", stock_qty: 0 }),
          variant({ id: "m", option1_value: "M", stock_qty: 2 }),
          variant({ id: "l", option1_value: "L", stock_qty: 9 }),
          variant({
            id: "xl",
            option1_value: "XL",
            stock_qty: 0,
            continue_selling_out_of_stock: true,
          }),
        ],
      }),
      // Wholly sold out: that's "can't be bought", not low stock.
      product({ id: "p2", variants: [variant({ stock_qty: 0 })] }),
    ]);
    expect(rows.map((r) => [r.variantLabel, r.left])).toEqual([
      ["S", 0],
      ["M", 2],
    ]);
  });

  test("can't be bought names every reason, live pieces only", () => {
    const rows = cantBuy([
      product({ id: "a", variants: [variant({ price: null, main_image_url: null })] }),
      product({ id: "b", variants: [variant({ stock_qty: 0 })] }),
      product({ id: "c", variants: [] }),
      product({ id: "d", status: "draft", variants: [variant({ price: null })] }),
      product({ id: "ok" }),
    ]);
    expect(rows.map((r) => [r.productId, r.reasons])).toEqual([
      ["a", ["price", "photo"]],
      ["b", ["sold-out"]],
      ["c", ["price", "photo"]],
    ]);
  });

  test("not selling: buyable, listed 14+ days, no sale in 30 days", () => {
    const rows = notSelling(
      [
        product({ id: "stale", created_at: daysAgo(40) }),
        product({ id: "older", created_at: daysAgo(90) }),
        product({ id: "fresh", created_at: daysAgo(3) }),
        product({ id: "sold", created_at: daysAgo(90) }),
        product({ id: "unbuyable", created_at: daysAgo(90), variants: [variant({ price: null })] }),
      ],
      [
        order({
          created_at: daysAgo(5),
          items: [
            { product_id: "sold", title: "s", image_url: null, unit_price_kobo: 1, quantity: 1 },
          ],
        }),
      ],
      NOW,
    );
    expect(rows.map((r) => r.productId)).toEqual(["older", "stale"]);
    expect(rows[1].listedDaysAgo).toBe(40);
  });

  test("not in a video: buyable pieces no published post links", () => {
    const rows = notInVideo(
      [product({ id: "a" }), product({ id: "b" }), product({ id: "c", status: "draft" })],
      [{ created_at: daysAgo(1), productIds: ["a"] }],
    );
    expect(rows.map((r) => r.productId)).toEqual(["b"]);
  });
});

describe("percentChange", () => {
  test("whole percent, null with nothing to compare", () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(5, 0)).toBeNull();
  });
});

describe("leftAtCheckout", () => {
  const w = periodWindows(30, NOW);
  const unpaid = (over: Partial<UnpaidOrder> = {}): UnpaidOrder => ({
    id: over.id ?? "u1",
    created_at: daysAgo(2),
    items_total_kobo: 2_000_000,
    buyer_id: null,
    guest_email: "ada@example.com",
    name: "Ada Obi",
    phone: "+2348031234567",
    items: [
      {
        product_id: "p1",
        title: "Ankara dress",
        image_url: null,
        unit_price_kobo: 2_000_000,
        quantity: 1,
      },
    ],
    ...over,
  });

  test("one person's tries are one row, shown by the latest", () => {
    const out = leftAtCheckout(
      [
        unpaid({ id: "a", created_at: daysAgo(3) }),
        // Same phone, the second time signed in.
        unpaid({ id: "b", created_at: daysAgo(1), phone: "+2348031234567", buyer_id: "acc" }),
      ],
      [],
      w.current,
      NOW,
    );
    expect(out.people).toBe(1);
    expect(out.leavers.rows[0].orderId).toBe("b");
    expect(out.leavers.rows[0].tries).toBe(2);
    expect(out.kobo).toBe(2_000_000);
    expect(out.pieces.rows[0]).toMatchObject({ productId: "p1", people: 1, kobo: 2_000_000 });
  });

  test("someone who paid after their last try came back, and isn't listed", () => {
    const out = leftAtCheckout(
      [unpaid({ created_at: daysAgo(3) })],
      [{ created_at: daysAgo(2), buyer_id: null, guest_email: "ADA@example.com" }],
      w.current,
      NOW,
    );
    expect(out.people).toBe(0);
    expect(out.cameBack).toBe(1);
    expect(out.leavers.total).toBe(0);
  });

  test("a paid order before the try doesn't count as coming back", () => {
    const out = leftAtCheckout(
      [unpaid({ created_at: daysAgo(1) })],
      [{ created_at: daysAgo(5), buyer_id: null, guest_email: "ada@example.com" }],
      w.current,
      NOW,
    );
    expect(out.people).toBe(1);
    expect(out.cameBack).toBe(0);
  });

  test("a try under an hour old may still be paid, so it waits", () => {
    const recent = new Date(NOW.getTime() - 20 * 60 * 1000).toISOString();
    expect(leftAtCheckout([unpaid({ created_at: recent })], [], w.current, NOW).people).toBe(0);
  });

  test("tries outside the period are left out", () => {
    expect(leftAtCheckout([unpaid({ created_at: daysAgo(45) })], [], w.current, NOW).people).toBe(
      0,
    );
  });

  test("pieces are ranked by how many people left them", () => {
    const shoe = {
      product_id: "p2",
      title: "Slides",
      image_url: null,
      unit_price_kobo: 500_000,
      quantity: 2,
    };
    const out = leftAtCheckout(
      [
        unpaid({ id: "a", phone: "+2348030000001", guest_email: "a@x.com", items: [shoe] }),
        unpaid({ id: "b", phone: "+2348030000002", guest_email: "b@x.com", items: [shoe] }),
        unpaid({ id: "c", phone: "+2348030000003", guest_email: "c@x.com" }),
      ],
      [],
      w.current,
      NOW,
    );
    expect(out.people).toBe(3);
    expect(out.pieces.rows.map((p) => [p.productId, p.people, p.kobo])).toEqual([
      ["p2", 2, 2_000_000],
      ["p1", 1, 2_000_000],
    ]);
  });

  test("buildGrowth puts it on every period", () => {
    const g = buildGrowth({
      orders: [],
      history: [],
      products: [],
      posts: [],
      pendingOffers: 0,
      unpaid: [unpaid({ created_at: daysAgo(10) })],
      truncated: false,
      now: NOW,
    });
    expect(g.periods[7].leftAtCheckout.people).toBe(0);
    expect(g.periods[30].leftAtCheckout.people).toBe(1);
    expect(g.periods[90].leftAtCheckout.people).toBe(1);
  });
});

import { describe, expect, test } from "bun:test";
import type { StorefrontData } from "./storefront-data";
import { productParam, withProduct } from "./product-link";
import { cardImage, plainLine, checkoutCard, shareCard, shareMeta } from "./share-meta";

const ID = "96295bac-984d-4d93-8903-7745065841c7";
const photo = (name: string) => `https://cdn.oakmonte.store/products/x/${name}`;
const tile = (over = {}) => ({
  id: ID,
  title: "Palm slides",
  photos: [{ url: photo("a.jpg"), variant: 0 }],
  variantCount: 1,
  price: 12500,
  compareAtPrice: null,
  ...over,
});

function data(over: Partial<StorefrontData> = {}): StorefrontData {
  return {
    store: {
      id: "s",
      brand_name: "Jade",
      owner_id: "o",
      logo_url: null,
      store_username: "jade",
      shipping_policy: null,
      custom_domain: null,
    },
    themeSlug: null,
    customization: null,
    catalog: { collections: [], products: [tile()], collectionCount: 0, looseProductCount: 1 },
    drops: [],
    counts: { followers: 0, wearing: 0 },
    ...over,
  };
}

describe("product links", () => {
  test("only a real id gets through", () => {
    expect(productParam(ID.toUpperCase())).toBe(ID);
    for (const bad of [undefined, 3, "", "abc", `${ID}x`, "a,b.eq.c"]) {
      expect(productParam(bad)).toBeUndefined();
    }
  });
  test("work on every address a store has", () => {
    expect(withProduct("https://amaka.com", ID)).toBe(`https://amaka.com/?product=${ID}`);
    expect(withProduct("https://oakmonte.store/shop/jade", ID)).toBe(
      `https://oakmonte.store/shop/jade?product=${ID}`,
    );
  });
});

describe("card pictures", () => {
  test("the seller's photos go through the resizer; a PNG asks for less", () => {
    expect(cardImage(photo("a.jpg"))).toContain("&w=828&");
    expect(cardImage(photo("a.PNG"))).toContain("&w=384&");
  });
  test("other hosts are left alone; placeholders and http are no picture", () => {
    expect(cardImage("https://cdn.shopify.com/a.png")).toBe("https://cdn.shopify.com/a.png");
    expect(cardImage("/assets/hero.jpg")).toBeNull();
    expect(cardImage("http://x.com/a.png")).toBeNull();
  });
  // The widths are written twice; Vercel answers 400 for one it doesn't know.
  test("ask only for widths vite.config.ts allows", async () => {
    const config = await Bun.file(new URL("../../vite.config.ts", import.meta.url)).text();
    const sizes = JSON.parse(/sizes: (\[[^\]]*\])/.exec(config)![1]) as number[];
    for (const name of ["a.jpg", "a.png"]) {
      expect(sizes).toContain(Number(/&w=(\d+)&/.exec(cardImage(photo(name))!)![1]));
    }
  });
});

test("a description is one plain line", () => {
  expect(plainLine('<div style="x">Soft &amp; warm<br>100%&nbsp;cotton&#33;</div>')).toBe(
    "Soft & warm 100% cotton!",
  );
  expect(plainLine("x".repeat(300))).toHaveLength(160);
  expect(plainLine(null)).toBe("");
});

describe("shareCard", () => {
  test("a store shows its own name and first photo", () => {
    const card = shareCard(data());
    expect(card.title).toBe("Jade");
    expect(card.description).toBe("Shop Palm slides and more from Jade.");
    expect(card.image).toContain(encodeURIComponent(photo("a.jpg")));
  });
  test("a product shows its name, price and link", () => {
    const card = shareCard(data({ linkedProduct: { tile: tile(), description: null } }));
    expect(card.title).toBe("Palm slides · ₦12,500");
    expect(card.description).toBe("Shop it from Jade.");
    expect(card.url).toEndWith(`?product=${ID}`);
  });
  test("no price is no price, not ₦0", () => {
    const card = shareCard(data({ linkedProduct: { tile: tile({ price: 0 }), description: "x" } }));
    expect(card.title).toBe("Palm slides");
    expect(shareMeta(card).some((m) => "property" in m && m.property?.startsWith("product:"))).toBe(
      false,
    );
  });
  test("a checkout link's card goes to checkout, on the store's own address", () => {
    const d = data();
    const linkedProduct = { tile: tile(), description: "x" };
    const card = checkoutCard({ store: d.store, linkedProduct });
    expect(card.title).toBe("Palm slides · ₦12,500");
    expect(card.description).toBe("Tap to buy from Jade.");
    expect(new URL(card.url).pathname).toBe(`/checkout/${ID}`);
    d.store.custom_domain = "amaka.com";
    expect(checkoutCard({ store: d.store, linkedProduct }).url).toBe(
      `https://amaka.com/checkout/${ID}`,
    );
  });
  test("a connected domain is the link", () => {
    const d = data();
    d.store.custom_domain = "amaka.com";
    expect(shareCard(d).url).toBe("https://amaka.com");
  });
  test("a store with no photos still has a picture", () => {
    const d = data({
      catalog: { collections: [], products: [], collectionCount: 0, looseProductCount: 0 },
    });
    expect(shareMeta(shareCard(d)).some((m) => "property" in m && m.property === "og:image")).toBe(
      true,
    );
  });
});

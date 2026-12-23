import { describe, expect, test } from "bun:test";
import {
  asksAboutProduct,
  cleanKeywords,
  commentsIn,
  DEFAULT_KEYWORDS,
  replyText,
  sendProblem,
} from "./instagram-replies";

describe("which comments ask about a product", () => {
  const asks = (text: string) => asksAboutProduct(text, DEFAULT_KEYWORDS);
  test("however it's written", () => {
    for (const text of ["price?", "PRICE pls 🙏", "Howmuch", "how  much is this", "Hm?", "príce"]) {
      expect(asks(text)).toBe(true);
    }
  });
  test("not a word inside another, and not just any comment", () => {
    for (const text of ["priceless 😍", "hmm nice", "So beautiful", "🔥🔥", ""]) {
      expect(asks(text)).toBe(false);
    }
  });
});

test("saved words are tidied, and nonsense refused", () => {
  expect(cleanKeywords([" Price ", "price", "How  Much", "!!", "x".repeat(40)])).toEqual([
    "price",
    "how much",
  ]);
  expect(cleanKeywords("price")).toBeNull();
  expect(cleanKeywords([1])).toBeNull();
});

describe("the message", () => {
  const product = { title: "Palm slides", price: 12500, url: "https://jade.oakmonte.store/p/1" };
  const base = { opening: "Hi!", storeName: "Jade", storeUrl: "https://jade.oakmonte.store" };
  test("names each product with its price and link", () => {
    expect(replyText({ ...base, products: [product, { ...product, price: null }] })).toBe(
      "Hi!\n\nPalm slides · ₦12,500\nhttps://jade.oakmonte.store/p/1\n\nPalm slides\nhttps://jade.oakmonte.store/p/1",
    );
  });
  test("sends the store when the post has no product", () => {
    expect(replyText({ ...base, products: [] })).toBe("Hi!\n\nJade\nhttps://jade.oakmonte.store");
  });
  test("always fits Instagram's limit", () => {
    const text = replyText({
      ...base,
      opening: "ẹ".repeat(200),
      products: Array(5).fill({ ...product, title: "ọ".repeat(300) }),
    });
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(1000);
    expect(text).toContain("/p/1");
  });
});

describe("comments in a delivery", () => {
  const delivery = (value: object, field = "comments") => ({
    object: "instagram",
    entry: [{ id: "17841400000000001", changes: [{ field, value }] }],
  });
  const value = { from: { id: "55" }, media: { id: "77" }, text: "price" };
  test("read under either name Meta gives the comment's id", () => {
    for (const named of [{ id: "99" }, { comment_id: "99" }]) {
      expect(commentsIn(delivery({ ...value, ...named }))).toEqual([
        {
          accountId: "17841400000000001",
          commentId: "99",
          mediaId: "77",
          personId: "55",
          text: "price",
        },
      ]);
    }
  });
  test("never the seller's own, another event, or a broken one", () => {
    const own = { ...value, id: "99", from: { id: "17841400000000001" } };
    expect(commentsIn(delivery(own))).toEqual([]);
    expect(commentsIn(delivery({ ...value, id: "99" }, "mentions"))).toEqual([]);
    expect(commentsIn(delivery(value))).toEqual([]);
    for (const bad of [null, 3, {}, { object: "page", entry: [] }, { object: "instagram" }]) {
      expect(commentsIn(bad)).toEqual([]);
    }
  });
});

test("a refused send: wait, reconnect or give up", () => {
  expect(sendProblem(503, null)).toBe("retry");
  expect(sendProblem(400, { code: 613 })).toBe("retry");
  expect(sendProblem(400, { code: 190 })).toBe("reconnect");
  expect(sendProblem(403, { code: 200 })).toBe("reconnect");
  // This one person can't be messaged; the connection is fine.
  expect(sendProblem(403, { code: 10, error_subcode: 2534022 })).toBe("drop");
  expect(sendProblem(400, { code: 100 })).toBe("drop");
});

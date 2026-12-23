import { describe, expect, test } from "bun:test";
import { shortCodeRange, shortProductUrl } from "./product-link";
import { shortLinkTarget } from "./short-link.server";

const ID = "96295bac-984d-4d93-8903-7745065841c7";
const one = [{ id: ID, handle: "jade" }];

describe("a short link", () => {
  test("sits on the store's own address, whichever it is", () => {
    expect(shortProductUrl("https://jade.oakmonte.store", ID, "p")).toBe(
      "https://jade.oakmonte.store/p/96295bac",
    );
    expect(shortProductUrl("https://amaka.com", ID.toUpperCase(), "buy")).toBe(
      "https://amaka.com/buy/96295bac",
    );
    expect(shortProductUrl("https://oakmonte.store/shop/jade", ID, "p")).toBe(
      "https://oakmonte.store/p/96295bac",
    );
  });

  test("its code covers the id it came from and nothing else is a code", () => {
    const range = shortCodeRange("96295BAC")!;
    expect(range.from <= ID && ID <= range.to).toBe(true);
    for (const bad of ["", "96295ba", "96295bacc", "96295baz", "../../st", "a,b.eq.c"]) {
      expect(shortCodeRange(bad)).toBeNull();
    }
  });

  test("opens the product, or pays for it", () => {
    expect(shortLinkTarget(one, "p", "jade")).toBe(`/?product=${ID}`);
    expect(shortLinkTarget(one, "p", null)).toBe(`/shop/jade?product=${ID}`);
    expect(shortLinkTarget(one, "buy", "jade")).toBe(`/checkout/${ID}`);
  });

  test("never guesses between two products", () => {
    expect(shortLinkTarget([], "p", "jade")).toBe("/");
    expect(shortLinkTarget([...one, { id: "x", handle: "ada" }], "buy", null)).toBe("/");
  });
});

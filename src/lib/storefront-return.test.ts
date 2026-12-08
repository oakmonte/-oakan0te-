import { expect, test } from "bun:test";
import { storeOfShopPath } from "./storefront-return";

test("the store handle in a storefront path, and nothing else", () => {
  expect(storeOfShopPath("/shop/first-one")).toBe("first-one");
  expect(storeOfShopPath("/shop/first-one/")).toBe("first-one");
  expect(storeOfShopPath("/messages")).toBeNull();
  expect(storeOfShopPath("/shop/a/b")).toBeNull();
});

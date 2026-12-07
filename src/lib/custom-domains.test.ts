import { expect, test } from "bun:test";
import { isOwnHost, normalizeDomain } from "./custom-domains.server";

test("normalizes what sellers paste", () => {
  expect(normalizeDomain("https://www.Amaka.com/shop?x=1")).toBe("www.amaka.com");
  expect(normalizeDomain(" amaka.com.ng ")).toBe("amaka.com.ng");
  expect(normalizeDomain("amaka")).toBe(null);
  expect(normalizeDomain("1.2.3.4")).toBe(null);
});

test("Oakmonte's own hosts can't be connected", () => {
  expect(normalizeDomain("oakmonte.store")).toBe(null);
  expect(normalizeDomain("amaka.oakmonte.store")).toBe(null);
  expect(normalizeDomain("x.vercel.app")).toBe(null);
  expect(isOwnHost("amaka.com")).toBe(false);
});

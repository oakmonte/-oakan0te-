import { describe, expect, test } from "bun:test";
import { choiceFromCookie, mayAskOn, sharedScope } from "./analytics-choice";

test("reads the answer, and only a real one", () => {
  expect(choiceFromCookie("a=1; oak_visits=yes; b=2")).toBe("yes");
  expect(choiceFromCookie("oak_visits=no")).toBe("no");
  expect(choiceFromCookie("oak_visits=maybe")).toBeNull();
  expect(choiceFromCookie("not_oak_visits=yes")).toBeNull();
  expect(choiceFromCookie("")).toBeNull();
});

test("one answer covers Oakmonte and its stores, not other domains", () => {
  expect(sharedScope("oakmonte.store")).toContain("Domain=oakmonte.store");
  expect(sharedScope("jade.oakmonte.store")).toContain("Domain=oakmonte.store");
  expect(sharedScope("amaka.com")).toBe("");
  expect(sharedScope("notoakmonte.store")).toBe("");
});

describe("mayAskOn", () => {
  test("arriving", () => {
    for (const p of ["/", "/home", "/store", "/shop/jade", "/learn", "/learn/selling"])
      expect(mayAskOn(p)).toBe(true);
  });
  test("never in the middle of something", () => {
    for (const p of ["/checkout/1", "/order/1", "/create", "/sign-in", "/store/products", "/rider"])
      expect(mayAskOn(p)).toBe(false);
  });
});

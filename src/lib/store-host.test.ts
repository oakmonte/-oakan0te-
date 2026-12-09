import { describe, expect, test } from "bun:test";
import {
  rewriteStoreHostIn,
  rewriteStoreHostOut,
  storeFromHost,
  isStorePath,
  storefrontUrl,
} from "./store-host";

describe("storeFromHost", () => {
  test("a store subdomain names its store", () => {
    expect(storeFromHost("reazy.oakmonte.store")).toBe("reazy");
    expect(storeFromHost("by-invitation.oakmonte.store")).toBe("by-invitation");
    expect(storeFromHost("Reazy.Oakmonte.Store")).toBe("reazy");
    expect(storeFromHost("reazy.localhost")).toBe("reazy");
  });

  test("the root, reserved names and deeper hosts are not stores", () => {
    expect(storeFromHost("oakmonte.store")).toBeNull();
    expect(storeFromHost("www.oakmonte.store")).toBeNull();
    expect(storeFromHost("cdn.oakmonte.store")).toBeNull();
    expect(storeFromHost("a.b.oakmonte.store")).toBeNull();
    expect(storeFromHost("localhost")).toBeNull();
    expect(storeFromHost("oakmonte-git-x.vercel.app")).toBeNull();
    expect(storeFromHost("evil-oakmonte.store")).toBeNull();
  });
});

describe("router rewrite", () => {
  test("a store subdomain's home becomes its /shop page, and back", () => {
    const inner = rewriteStoreHostIn(new URL("https://reazy.oakmonte.store/?x=1"));
    expect(inner?.pathname).toBe("/shop/reazy");
    expect(inner?.search).toBe("?x=1");
    expect(rewriteStoreHostOut(new URL("https://reazy.oakmonte.store/shop/reazy"))?.pathname).toBe(
      "/",
    );
  });

  test("other paths and hosts pass through untouched", () => {
    expect(rewriteStoreHostIn(new URL("https://reazy.oakmonte.store/cart"))).toBeUndefined();
    expect(rewriteStoreHostIn(new URL("https://oakmonte.store/"))).toBeUndefined();
    expect(rewriteStoreHostOut(new URL("https://reazy.oakmonte.store/shop/other"))).toBeUndefined();
    expect(rewriteStoreHostOut(new URL("https://oakmonte.store/shop/reazy"))).toBeUndefined();
  });
});

test("a custom domain is no store without the server's cookie", () => {
  expect(storeFromHost("amaka.com")).toBe(null);
  expect(storeFromHost("oakmonte.store")).toBe(null);
});

test("a connected custom domain is the link to share", () => {
  expect(storefrontUrl("amaka", "https://oakmonte.store", "amaka.com")).toBe("https://amaka.com");
});

describe("isStorePath", () => {
  test("the store and the buyer's way through it", () => {
    for (const p of [
      "/",
      "/shop/reazy",
      "/cart",
      "/checkout/cart",
      "/checkout/abc",
      "/order/x",
      "/rider/AbCdEfGhIjKlMnOpQrStUv",
      "/d/AbCdEfGhIjKlMnOpQrStUv",
      "/orders",
      "/api/orders",
      "/relay/us/e/",
      "/favicon.ico",
      "/sw.js",
      "/privacy",
    ]) {
      expect(isStorePath(p)).toBe(true);
    }
  });

  test("never the seller app", () => {
    for (const p of [
      "/home",
      "/store",
      "/store/growth",
      "/create",
      "/messages",
      "/sign-in",
      "/welcome",
      "/profile/x",
      "/settings",
      "/staff",
    ]) {
      expect(isStorePath(p)).toBe(false);
    }
  });
});

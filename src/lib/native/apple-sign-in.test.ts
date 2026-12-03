import { afterEach, describe, expect, test } from "bun:test";
import { appleErrorMessage, canUseNativeAppleSignIn } from "./apple-sign-in";

const g = globalThis as unknown as { window?: unknown };
const original = g.window;

function fakeWindow(capacitor: unknown) {
  g.window = { Capacitor: capacitor };
}

afterEach(() => {
  g.window = original;
});

describe("canUseNativeAppleSignIn", () => {
  const ios = {
    isNativePlatform: () => true,
    getPlatform: () => "ios",
    isPluginAvailable: (name: string) => name === "AppleSignIn",
    registerPlugin: () => ({}),
  };

  test("the iOS app with the plugin", () => {
    fakeWindow(ios);
    expect(canUseNativeAppleSignIn()).toBe(true);
  });

  test("a browser: no bridge", () => {
    g.window = {};
    expect(canUseNativeAppleSignIn()).toBe(false);
  });

  test("the Android app keeps the web flow", () => {
    fakeWindow({ ...ios, getPlatform: () => "android" });
    expect(canUseNativeAppleSignIn()).toBe(false);
  });

  test("an older iOS build without the plugin keeps the web flow", () => {
    fakeWindow({ ...ios, isPluginAvailable: () => false });
    expect(canUseNativeAppleSignIn()).toBe(false);
  });
});

describe("appleErrorMessage", () => {
  test("a closed sheet says nothing", () => {
    expect(appleErrorMessage("CANCELED")).toBeNull();
  });

  test("anything else asks them to retry", () => {
    expect(appleErrorMessage("FAILED")).toMatch(/try again/);
    expect(appleErrorMessage(undefined)).toMatch(/try again/);
  });
});

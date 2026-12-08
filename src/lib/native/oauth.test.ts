import { describe, expect, test } from "bun:test";
import {
  appBounceUrl,
  appConnectBounceUrl,
  appReturnPath,
  isAppReturn,
  returnParams,
} from "./oauth";

const SITE = "https://oakmonte.store";

describe("isAppReturn", () => {
  test("a Google return with the app's state prefix", () => {
    expect(isAppReturn(new URL(`${SITE}/auth/callback#id_token=t&state=app.abc`))).toBe(true);
  });
  test("a Supabase (Apple) return with the app marker", () => {
    expect(isAppReturn(new URL(`${SITE}/auth/callback?app=1&code=xyz`))).toBe(true);
  });
  test("an ordinary web return is not the app's", () => {
    expect(isAppReturn(new URL(`${SITE}/auth/callback#id_token=t&state=abc`))).toBe(false);
    expect(isAppReturn(new URL(`${SITE}/auth/callback?code=xyz`))).toBe(false);
    expect(isAppReturn(new URL(`${SITE}/auth/callback`))).toBe(false);
  });
});

describe("returnParams", () => {
  test("merges query and fragment", () => {
    const params = returnParams(new URL(`${SITE}/auth/callback?app=1#id_token=t&state=s`));
    expect(params.get("app")).toBe("1");
    expect(params.get("id_token")).toBe("t");
    expect(params.get("state")).toBe("s");
  });
});

describe("appBounceUrl", () => {
  const google = new URL(`${SITE}/auth/callback#id_token=a.b.c&state=app.123`);

  test("Android: an intent naming the app's package, params in the query", () => {
    const url = appBounceUrl(google, true);
    expect(url).toBe(
      "intent://auth/callback?id_token=a.b.c&state=app.123#Intent;scheme=store.oakmonte.app;package=store.oakmonte.app;end",
    );
  });

  test("elsewhere: the bare custom scheme", () => {
    expect(appBounceUrl(google, false)).toBe(
      "store.oakmonte.app://auth/callback?id_token=a.b.c&state=app.123",
    );
  });

  test("a PKCE code keeps the app marker", () => {
    const url = appBounceUrl(new URL(`${SITE}/auth/callback?app=1&code=xyz`), false);
    expect(url).toBe("store.oakmonte.app://auth/callback?app=1&code=xyz");
  });
});

describe("appReturnPath", () => {
  test("Google via App Link: the fragment survives, marked as the app's", () => {
    expect(appReturnPath(`${SITE}/auth/callback#id_token=a.b.c&state=app.1`, SITE)).toBe(
      "/auth/callback?app=1#id_token=a.b.c&state=app.1",
    );
  });

  test("Google via the bounce: query params move back into the fragment", () => {
    expect(
      appReturnPath("store.oakmonte.app://auth/callback?id_token=a.b.c&state=app.1", SITE),
    ).toBe("/auth/callback?app=1#id_token=a.b.c&state=app.1");
  });

  test("Google cancelled: the error goes where finishGoogleSignIn reads it", () => {
    expect(
      appReturnPath("store.oakmonte.app://auth/callback?error=access_denied&state=app.1", SITE),
    ).toBe("/auth/callback?app=1#error=access_denied&state=app.1");
  });

  test("Apple / Supabase PKCE: the code stays in the query", () => {
    expect(appReturnPath(`${SITE}/auth/callback?app=1&code=xyz`, SITE)).toBe(
      "/auth/callback?app=1&code=xyz",
    );
    expect(appReturnPath("store.oakmonte.app://auth/callback?app=1&code=xyz", SITE)).toBe(
      "/auth/callback?app=1&code=xyz",
    );
  });

  test("a Supabase error description passes through", () => {
    expect(
      appReturnPath("store.oakmonte.app://auth/callback?app=1&error_description=Bad+thing", SITE),
    ).toBe("/auth/callback?app=1&error_description=Bad+thing");
  });

  test("another link into our site opens that page", () => {
    expect(appReturnPath(`${SITE}/shop/doomn?x=1`, SITE)).toBe("/shop/doomn?x=1");
  });

  test("anything else is refused", () => {
    expect(appReturnPath("https://evil.example/auth/callback#id_token=t", SITE)).toBeNull();
    expect(appReturnPath("store.oakmonte.app://somewhere/else", SITE)).toBeNull();
    expect(appReturnPath("not a url", SITE)).toBeNull();
  });
});

describe("connect returns", () => {
  test("bounces a connect back to the app", () => {
    expect(appConnectBounceUrl("shopify", "?code=c&state=app.x", true)).toBe(
      "intent://connect/shopify?code=c&state=app.x#Intent;scheme=store.oakmonte.app;package=store.oakmonte.app;end",
    );
    expect(appConnectBounceUrl("instagram", "code=c", false)).toBe(
      "store.oakmonte.app://connect/instagram?code=c",
    );
  });

  test("loads the app's connect return as /connect/<provider>", () => {
    expect(appReturnPath("store.oakmonte.app://connect/shopify?code=c&state=app.x", SITE)).toBe(
      "/connect/shopify?code=c&state=app.x",
    );
    expect(appReturnPath("store.oakmonte.app://connect/evil?code=c", SITE)).toBeNull();
  });
});

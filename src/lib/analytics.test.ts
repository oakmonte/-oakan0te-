import { describe, expect, test } from "bun:test";
import type { CaptureResult } from "posthog-js";
import { cleanUrl, scrubEvent } from "./analytics";

describe("cleanUrl", () => {
  test("drops the fragment, where auth redirects put tokens", () => {
    expect(
      cleanUrl("https://oakmonte.store/auth/callback#access_token=abc&refresh_token=def"),
    ).toBe("https://oakmonte.store/auth/callback");
  });

  test("keeps campaign tags, drops every other parameter", () => {
    expect(
      cleanUrl("https://amaka.oakmonte.store/?utm_source=ig&code=secret&ref=tiktok&email=a%40b.co"),
    ).toBe("https://amaka.oakmonte.store/?utm_source=ig&ref=tiktok");
  });

  test("leaves a non-URL alone", () => {
    expect(cleanUrl("$direct")).toBe("$direct");
  });
});

describe("scrubEvent", () => {
  test("cleans URLs in properties and person properties", () => {
    const event = {
      uuid: "1",
      event: "$pageview",
      properties: {
        $current_url: "https://oakmonte.store/order/1?reference=x#t",
        $referrer: "https://l.instagram.com/?u=x",
        store_id: "s",
      },
      $set_once: { $initial_current_url: "https://oakmonte.store/?token=t&utm_medium=bio" },
    } as unknown as CaptureResult;
    const out = scrubEvent(event)!;
    expect(out.properties.$current_url).toBe("https://oakmonte.store/order/1");
    expect(out.properties.$referrer).toBe("https://l.instagram.com/");
    expect(out.properties.store_id).toBe("s");
    expect((out.$set_once as Record<string, string>).$initial_current_url).toBe(
      "https://oakmonte.store/?utm_medium=bio",
    );
  });
});

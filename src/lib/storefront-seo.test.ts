import { createClient } from "@supabase/supabase-js";
import { expect, spyOn, test } from "bun:test";
import { storeCanonicalAddress, storeForDomain } from "./custom-domains.server";
import type { Database } from "./integrations/my-supabase/types";
import { fetchStorefrontData } from "./storefront-data";

const jade = { id: "00000000-0000-4000-8000-000000000001", store_username: "jade" };
const primary = "https://jade.oakmonte.store/";
const canonical = (domain: string) => storeCanonicalAddress({ ...jade, custom_domain: domain });

test("a store without a verified domain uses its Oakmonte subdomain", async () => {
  expect(await storeCanonicalAddress({ ...jade, custom_domain: null })).toEqual({
    url: primary,
    cacheable: true,
  });
  expect((await canonical("not a domain")).url).toBe(primary);
  expect(
    (await storeCanonicalAddress({ ...jade, store_username: "legacy.handle", custom_domain: null }))
      .url,
  ).toBe("https://oakmonte.store/shop/legacy.handle");
});

async function withProviders(
  run: (controls: {
    setFailure: (failure: "vercel" | "dns" | null) => void;
    advance: (ms: number) => void;
    fetchCount: () => number;
  }) => Promise<void>,
) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("oakmonte-domain:" + jade.id),
  );
  const proof = Array.from(new Uint8Array(bytes).slice(0, 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const previousToken = process.env.VERCEL_TOKEN;
  const previousKey = process.env.MY_SUPABASE_SERVICE_ROLE_KEY;
  process.env.VERCEL_TOKEN = "test-only";
  process.env.MY_SUPABASE_SERVICE_ROLE_KEY = "test-only";
  let failure: "vercel" | "dns" | null = null;
  let now = Date.now();
  const clock = spyOn(Date, "now").mockImplementation(() => now);
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "cloudflare-dns.com") {
      if (failure === "dns") throw new DOMException("DNS timed out", "TimeoutError");
      const name = url.searchParams.get("name");
      return Response.json({
        Status: 0,
        Answer:
          name === "_oakmonte.no-ownership.example"
            ? []
            : [{ type: 16, data: '"oakmonte-verify=' + proof + '"' }],
      });
    }
    if (url.hostname === "api.vercel.com") {
      if (failure === "vercel") return Response.json({}, { status: 503 });
      if (url.pathname.endsWith("/config")) {
        return Response.json({ misconfigured: url.pathname.includes("dns-pending.example") });
      }
      return Response.json({
        verified: !url.pathname.endsWith("/unverified.example"),
        redirect: url.pathname.endsWith("/redirect.example") ? "www.redirect.example" : null,
      });
    }
    if (url.pathname === "/rest/v1/stores") {
      return Response.json(
        url.searchParams.get("custom_domain") === "eq.redirect.example" ? [jade] : [],
      );
    }
    throw new Error("Unexpected domain verification request: " + url.hostname);
  });
  try {
    await run({
      setFailure: (value) => {
        failure = value;
      },
      advance: (ms) => {
        now += ms;
      },
      fetchCount: () => fetchMock.mock.calls.length,
    });
  } finally {
    clock.mockRestore();
    fetchMock.mockRestore();
    if (previousToken === undefined) delete process.env.VERCEL_TOKEN;
    else process.env.VERCEL_TOKEN = previousToken;
    if (previousKey === undefined) delete process.env.MY_SUPABASE_SERVICE_ROLE_KEY;
    else process.env.MY_SUPABASE_SERVICE_ROLE_KEY = previousKey;
  }
}

test("the connected canonical requires ownership, Vercel verification and working DNS", async () => {
  await withProviders(async ({ fetchCount }) => {
    const results = await Promise.all([canonical("fashion.example"), canonical("fashion.example")]);
    expect(results).toEqual(Array(2).fill({ url: "https://fashion.example/", cacheable: true }));
    expect(fetchCount()).toBe(3);
    for (const domain of ["no-ownership.example", "unverified.example", "dns-pending.example"]) {
      expect(await canonical(domain)).toEqual({ url: primary, cacheable: true });
    }
  });
});

test("Vercel failures and DNS timeouts retain the confirmed canonical", async () => {
  await withProviders(async ({ setFailure, advance }) => {
    const domain = "stable.example";
    const confirmed = { url: "https://stable.example/", cacheable: true };
    expect(await canonical(domain)).toEqual(confirmed);
    advance(61_000);
    setFailure("vercel");
    expect(await canonical(domain)).toEqual(confirmed);
    advance(6_000);
    setFailure("dns");
    expect(await canonical(domain)).toEqual(confirmed);
    expect(await canonical("unknown.example")).toEqual({ url: primary, cacheable: false });
    advance(6_000);
    setFailure(null);
    expect(await canonical("unknown.example")).toEqual({
      url: "https://unknown.example/",
      cacheable: true,
    });
  });
});

test("a Vercel redirect points the canonical and storefront routing at its www target", async () => {
  await withProviders(async () => {
    expect(await canonical("redirect.example")).toEqual({
      url: "https://www.redirect.example/",
      cacheable: true,
    });
    expect(await storeForDomain("www.redirect.example")).toBe("jade");
  });
});

test("only a successful empty store lookup means the storefront is missing", async () => {
  const publicClient = (response: () => Response) =>
    createClient<Database>("https://supabase.example", "anon", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input) => {
          expect(new URL(String(input)).pathname).toBe("/rest/v1/stores");
          return response();
        },
      },
    });
  expect(
    await fetchStorefrontData(
      publicClient(() => Response.json([])),
      "missing",
    ),
  ).toBeNull();
  const unavailable = publicClient(() =>
    Response.json({ message: "temporarily unavailable" }, { status: 500 }),
  );
  await expect(fetchStorefrontData(unavailable, "jade")).rejects.toThrow("store lookup failed");
});

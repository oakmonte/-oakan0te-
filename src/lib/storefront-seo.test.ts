import { createClient } from "@supabase/supabase-js";
import { expect, spyOn, test } from "bun:test";
import { storeCanonicalUrl } from "./custom-domains.server";
import type { Database } from "./integrations/my-supabase/types";
import { fetchStorefrontData } from "./storefront-data";

const jade = { id: "00000000-0000-4000-8000-000000000001", store_username: "jade" };

test("a store without a verified domain uses its Oakmonte subdomain", async () => {
  expect(await storeCanonicalUrl({ ...jade, custom_domain: null })).toBe(
    "https://jade.oakmonte.store/",
  );
  expect(await storeCanonicalUrl({ ...jade, custom_domain: "not a domain" })).toBe(
    "https://jade.oakmonte.store/",
  );
  expect(
    await storeCanonicalUrl({ ...jade, store_username: "legacy.handle", custom_domain: null }),
  ).toBe("https://oakmonte.store/shop/legacy.handle");
});

test("a connected domain must have store ownership, Vercel verification and working DNS", async () => {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("oakmonte-domain:" + jade.id),
  );
  const proof = Array.from(new Uint8Array(bytes).slice(0, 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const previousToken = process.env.VERCEL_TOKEN;
  process.env.VERCEL_TOKEN = "test-only";
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "cloudflare-dns.com") {
      const name = url.searchParams.get("name");
      return Response.json({
        Answer:
          name === "_oakmonte.no-ownership.example"
            ? []
            : [{ type: 16, data: '"oakmonte-verify=' + proof + '"' }],
      });
    }
    if (url.hostname === "api.vercel.com") {
      return url.pathname.endsWith("/config")
        ? Response.json({ misconfigured: url.pathname.includes("dns-pending.example") })
        : Response.json({ verified: !url.pathname.endsWith("/unverified.example") });
    }
    throw new Error("Unexpected domain verification request: " + url.hostname);
  });
  try {
    const connected = { ...jade, custom_domain: "fashion.example" };
    for (const address of await Promise.all([
      storeCanonicalUrl(connected),
      storeCanonicalUrl(connected),
    ])) {
      expect(address).toBe("https://fashion.example/");
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const domain of ["no-ownership.example", "unverified.example", "dns-pending.example"]) {
      expect(await storeCanonicalUrl({ ...jade, custom_domain: domain })).toBe(
        "https://jade.oakmonte.store/",
      );
    }
  } finally {
    fetchMock.mockRestore();
    if (previousToken === undefined) delete process.env.VERCEL_TOKEN;
    else process.env.VERCEL_TOKEN = previousToken;
  }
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

  const missing = publicClient(() => Response.json([]));
  expect(await fetchStorefrontData(missing, "missing")).toBeNull();

  const unavailable = publicClient(() =>
    Response.json({ message: "temporarily unavailable" }, { status: 500 }),
  );
  await expect(fetchStorefrontData(unavailable, "jade")).rejects.toThrow("store lookup failed");
});

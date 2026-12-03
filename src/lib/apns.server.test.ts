import { afterEach, expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http2";
import type { AddressInfo } from "node:net";
import {
  APNS_MAX_PAYLOAD_BYTES,
  apnsConfigFromEnv,
  buildApnsPayload,
  buildProviderToken,
  resetProviderTokenCache,
  sendApns,
  type ApnsConfig,
} from "./apns.server";

function makeKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return { pem, publicKey };
}

function makeConfig(pem: string, overrides: Partial<ApnsConfig> = {}): ApnsConfig {
  return {
    keyId: "ABC123DEFG",
    teamId: "TEAM123456",
    privateKey: pem,
    topic: "store.oakmonte.app",
    environment: "production",
    origin: "https://api.push.apple.com",
    ...overrides,
  };
}

function decodePart(part: string) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

const TOKEN_A = "a".repeat(64);
const TOKEN_B = "0123456789ABCDEF".repeat(4);

afterEach(() => resetProviderTokenCache());

// ---------------------------------------------------------------- provider token

test("provider token is an ES256 JWT that verifies with the public key", () => {
  const { pem, publicKey } = makeKey();
  const token = buildProviderToken(makeConfig(pem), 1_700_000_000);
  const [header, claims, signature] = token.split(".");

  expect(decodePart(header)).toEqual({ alg: "ES256", kid: "ABC123DEFG" });
  expect(decodePart(claims)).toEqual({ iss: "TEAM123456", iat: 1_700_000_000 });

  const raw = Buffer.from(signature, "base64url");
  expect(raw.length).toBe(64); // r || s, not DER
  expect(
    verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      raw,
    ),
  ).toBe(true);
  expect(token).not.toMatch(/[=+/]/);
});

test("provider token is reused for 50 minutes, then re-minted", () => {
  const { pem } = makeKey();
  const config = makeConfig(pem);
  const t0 = 1_700_000_000;
  const first = buildProviderToken(config, t0);
  expect(buildProviderToken(config, t0 + 60)).toBe(first);
  expect(buildProviderToken(config, t0 + 50 * 60 - 1)).toBe(first);

  const fresh = buildProviderToken(config, t0 + 50 * 60);
  expect(fresh).not.toBe(first);
  expect(decodePart(fresh.split(".")[1]).iat).toBe(t0 + 50 * 60);
  expect(buildProviderToken(config, t0 + 51 * 60)).toBe(fresh);
});

test("a different key or team doesn't reuse the cached token", () => {
  const { pem } = makeKey();
  const first = buildProviderToken(makeConfig(pem), 1_700_000_000);
  const otherTeam = buildProviderToken(
    makeConfig(pem, { teamId: "OTHERTEAM1" }),
    1_700_000_000 + 10,
  );
  expect(otherTeam).not.toBe(first);
  expect(decodePart(otherTeam.split(".")[1]).iss).toBe("OTHERTEAM1");
});

// ---------------------------------------------------------------- env

test("env: missing values mean not configured", () => {
  const { pem } = makeKey();
  expect(apnsConfigFromEnv({})).toBeNull();
  expect(apnsConfigFromEnv({ APNS_KEY_ID: "ABC123DEFG", APPLE_TEAM_ID: "TEAM123456" })).toBeNull();
  expect(apnsConfigFromEnv({ APPLE_TEAM_ID: "TEAM123456", APNS_PRIVATE_KEY: pem })).toBeNull();
  expect(apnsConfigFromEnv({ APNS_KEY_ID: "ABC123DEFG", APNS_PRIVATE_KEY: pem })).toBeNull();
});

test("env: malformed values mean not configured", () => {
  const { pem } = makeKey();
  const base = { APNS_KEY_ID: "ABC123DEFG", APPLE_TEAM_ID: "TEAM123456", APNS_PRIVATE_KEY: pem };
  const quiet = console.error;
  console.error = () => {};
  try {
    expect(apnsConfigFromEnv({ ...base, APNS_KEY_ID: "short" })).toBeNull();
    expect(apnsConfigFromEnv({ ...base, APPLE_TEAM_ID: "TOO-LONG-TEAM" })).toBeNull();
    expect(apnsConfigFromEnv({ ...base, APNS_PRIVATE_KEY: "not a key" })).toBeNull();
  } finally {
    console.error = quiet;
  }
});

test("env: defaults to production and the app's bundle ID", () => {
  const { pem } = makeKey();
  const config = apnsConfigFromEnv({
    APNS_KEY_ID: "ABC123DEFG",
    APPLE_TEAM_ID: "TEAM123456",
    APNS_PRIVATE_KEY: pem,
  });
  expect(config).not.toBeNull();
  expect(config!.topic).toBe("store.oakmonte.app");
  expect(config!.environment).toBe("production");
  expect(config!.origin).toBe("https://api.push.apple.com");
});

test("env: sandbox host and custom topic", () => {
  const { pem } = makeKey();
  const config = apnsConfigFromEnv({
    APNS_KEY_ID: "ABC123DEFG",
    APPLE_TEAM_ID: "TEAM123456",
    APNS_PRIVATE_KEY: pem,
    APNS_TOPIC: "store.oakmonte.app.dev",
    APNS_HOST: "sandbox",
  });
  expect(config!.environment).toBe("sandbox");
  expect(config!.origin).toBe("https://api.sandbox.push.apple.com");
  expect(config!.topic).toBe("store.oakmonte.app.dev");
});

test('env: a key stored with literal "\\n" escapes still signs', () => {
  const { pem, publicKey } = makeKey();
  const escaped = pem.trim().replace(/\n/g, "\\n");
  expect(escaped).not.toContain("\n");
  const config = apnsConfigFromEnv({
    APNS_KEY_ID: "ABC123DEFG",
    APPLE_TEAM_ID: "TEAM123456",
    APNS_PRIVATE_KEY: `"${escaped}"`,
  });
  expect(config).not.toBeNull();
  expect(config!.privateKey).toContain("-----BEGIN PRIVATE KEY-----\n");
  expect(config!.privateKey).not.toContain("\\n");

  const [header, claims, signature] = buildProviderToken(config!, 1_700_000_000).split(".");
  expect(
    verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    ),
  ).toBe(true);
});

// ---------------------------------------------------------------- payload

test("payload: alert, sound, thread, badge, top-level url and data", () => {
  const payload = buildApnsPayload({
    title: "New order",
    body: "Ada bought the linen shirt",
    url: "/store/orders/123",
    badge: 3,
    threadId: "orders",
    data: { orderId: "123", aps: { evil: true }, url: "/elsewhere" },
  });
  expect(payload).toEqual({
    aps: {
      alert: { title: "New order", body: "Ada bought the linen shirt" },
      sound: "default",
      "thread-id": "orders",
      badge: 3,
    },
    url: "/store/orders/123",
    orderId: "123",
  });
});

test("payload: optional keys are left out", () => {
  const payload = buildApnsPayload({ title: "Hi", body: "There" });
  expect(payload).toEqual({ aps: { alert: { title: "Hi", body: "There" }, sound: "default" } });
  expect("url" in payload).toBe(false);
});

test("payload: a long body is cut to fit 4096 bytes", () => {
  const body = "Ẹ káàbọ̀ 👋 ".repeat(1000);
  const payload = buildApnsPayload({ title: "Long", body, url: "/x" });
  const bytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  expect(bytes).toBeLessThanOrEqual(APNS_MAX_PAYLOAD_BYTES);
  expect(bytes).toBeGreaterThan(APNS_MAX_PAYLOAD_BYTES - 16);
  expect(payload.aps.alert.body.endsWith("…")).toBe(true);
  expect(body.startsWith(payload.aps.alert.body.slice(0, -1))).toBe(true);
  // No split surrogate pair.
  expect(payload.aps.alert.body).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  expect(payload.aps.alert.title).toBe("Long");
  expect(payload.url).toBe("/x");
});

test("payload: data that can't fit throws", () => {
  expect(() =>
    buildApnsPayload({ title: "t", body: "b", data: { blob: "x".repeat(5000) } }),
  ).toThrow();
});

// ---------------------------------------------------------------- send (no network)

test("send: not configured reports every token without sending", async () => {
  const results = await sendApns([TOKEN_A], { title: "t", body: "b" }, null);
  expect(results).toEqual([
    { token: TOKEN_A, ok: false, status: 0, reason: "NotConfigured", unregistered: false },
  ]);
});

test("send: invalid tokens are skipped without connecting", async () => {
  const { pem } = makeKey();
  // Port 9 on localhost: would fail loudly if anything tried to connect.
  const config = makeConfig(pem, { origin: "http://127.0.0.1:9" });
  const results = await sendApns(
    ["not-hex", "abc", "z".repeat(64)],
    { title: "t", body: "b" },
    config,
  );
  expect(results.map((r) => r.reason)).toEqual([
    "InvalidTokenFormat",
    "InvalidTokenFormat",
    "InvalidTokenFormat",
  ]);
  expect(results.every((r) => !r.ok && !r.unregistered && r.status === 0)).toBe(true);
});

test("send: headers, path, body and Apple's error replies (local HTTP/2 server)", async () => {
  const { pem, publicKey } = makeKey();
  const seen: { headers: IncomingHttpHeaders; body: string }[] = [];
  const server = createServer();
  server.on("stream", (stream, headers) => {
    let body = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => (body += chunk));
    stream.on("end", () => {
      seen.push({ headers, body });
      const path = String(headers[":path"]);
      if (path.endsWith(TOKEN_A)) {
        stream.respond({ ":status": 200, "apns-id": "x" });
        stream.end();
      } else if (path.endsWith(TOKEN_B.toLowerCase())) {
        stream.respond({ ":status": 410, "content-type": "application/json" });
        stream.end(JSON.stringify({ reason: "Unregistered", timestamp: 1 }));
      } else {
        stream.respond({ ":status": 400, "content-type": "application/json" });
        stream.end(JSON.stringify({ reason: "BadDeviceToken" }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const config = makeConfig(pem, { origin: `http://127.0.0.1:${port}` });
    const tokenC = "c".repeat(64);
    const results = await sendApns(
      [TOKEN_A, TOKEN_B, "bad", tokenC, TOKEN_A],
      { title: "Shipped", body: "On its way", url: "/orders/9" },
      config,
    );

    expect(results).toEqual([
      { token: TOKEN_A, ok: true, status: 200, unregistered: false },
      { token: TOKEN_B, ok: false, status: 410, reason: "Unregistered", unregistered: true },
      { token: "bad", ok: false, status: 0, reason: "InvalidTokenFormat", unregistered: false },
      { token: tokenC, ok: false, status: 400, reason: "BadDeviceToken", unregistered: true },
      { token: TOKEN_A, ok: true, status: 200, unregistered: false },
    ]);

    // Duplicates go out once; the invalid token never does.
    expect(seen.length).toBe(3);
    const first = seen.find((s) => String(s.headers[":path"]).endsWith(TOKEN_A))!;
    expect(first.headers[":method"]).toBe("POST");
    expect(first.headers[":path"]).toBe(`/3/device/${TOKEN_A}`);
    expect(first.headers["apns-topic"]).toBe("store.oakmonte.app");
    expect(first.headers["apns-push-type"]).toBe("alert");
    expect(first.headers["apns-priority"]).toBe("10");
    expect(first.headers["content-type"]).toBe("application/json");
    const expiration = Number(first.headers["apns-expiration"]);
    const now = Math.floor(Date.now() / 1000);
    expect(expiration).toBeGreaterThan(now + 86_400 - 60);
    expect(expiration).toBeLessThanOrEqual(now + 86_400);

    const auth = String(first.headers.authorization);
    expect(auth.startsWith("bearer ")).toBe(true);
    const [header, claims, signature] = auth.slice("bearer ".length).split(".");
    expect(
      verify(
        "sha256",
        Buffer.from(`${header}.${claims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);

    expect(JSON.parse(first.body)).toEqual({
      aps: { alert: { title: "Shipped", body: "On its way" }, sound: "default" },
      url: "/orders/9",
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

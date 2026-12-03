import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { connect, constants as http2Constants, type ClientHttp2Session } from "node:http2";

// Server-only Apple Push Notification service (APNs) sender for the iOS app.
// It talks to Apple directly over HTTP/2 with a token-based (.p8) provider
// key: no certificates, no third-party SDK, nothing but node:crypto and
// node:http2. Nothing here runs until the env vars below are set; until then
// apnsConfigFromEnv() returns null and sendApns() reports every token as
// "NotConfigured" instead of throwing.
//
// Env vars Diadem must set in Vercel (Production, and Preview if wanted):
//   APNS_KEY_ID       10-character Key ID shown next to the key in the portal
//   APPLE_TEAM_ID     10-character Team ID (Membership details)
//   APNS_PRIVATE_KEY  the whole .p8 file, BEGIN/END lines included. Literal
//                     "\n" escapes are accepted, since Vercel often stores a
//                     pasted multi-line value that way.
//   APNS_TOPIC        optional; the app's bundle ID. Default "store.oakmonte.app".
//   APNS_HOST         optional; "production" (default, api.push.apple.com) or
//                     "sandbox" (api.sandbox.push.apple.com). TestFlight and
//                     App Store builds use production; only a build run
//                     straight from Xcode gets sandbox tokens.
//
// The .p8 key is created once in the Apple Developer portal: Certificates,
// IDs & Profiles -> Keys -> "+" -> enable Apple Push Notifications service
// (APNs). Only the Account Holder (or an Admin) can create it, and Apple lets
// you download the file exactly once -- keep it somewhere safe. One key works
// for every app on the team and for both production and sandbox.
//
// This module doesn't know where device tokens are stored. The shared push
// plumbing (built in the Android session) loads the tokens and calls
// sendApns() for rows with platform 'ios', then deletes the tokens the result
// marks `unregistered`.

export type ApnsEnvironment = "production" | "sandbox";

export type ApnsConfig = {
  keyId: string;
  teamId: string;
  /** PEM (PKCS#8) contents of the .p8 file, with real newlines. */
  privateKey: string;
  /** The app's bundle ID. */
  topic: string;
  environment: ApnsEnvironment;
  /** e.g. "https://api.push.apple.com". Tests point it at a local server. */
  origin: string;
};

export type ApnsNotification = {
  title: string;
  body: string;
  /** Deep link the app opens on tap (read from notification.data.url). */
  url?: string;
  badge?: number;
  /** Groups notifications in Notification Centre (aps.thread-id). */
  threadId?: string;
  /** Extra top-level keys for the app. Can't override `aps` or `url`. */
  data?: Record<string, unknown>;
};

export type ApnsPayload = {
  aps: {
    alert: { title: string; body: string };
    sound: "default";
    "thread-id"?: string;
    badge?: number;
  };
  url?: string;
  [key: string]: unknown;
};

export type ApnsResult = {
  /** The token exactly as passed in, so the caller can match/delete its row. */
  token: string;
  ok: boolean;
  /** HTTP status from Apple; 0 when nothing came back (not sent, timeout, connection error). */
  status: number;
  reason?: string;
  /** True when the token is dead for this app and should be deleted. */
  unregistered: boolean;
};

const HOSTS: Record<ApnsEnvironment, string> = {
  production: "api.push.apple.com",
  sandbox: "api.sandbox.push.apple.com",
};

const DEFAULT_TOPIC = "store.oakmonte.app";
const TOKEN_REUSE_SECONDS = 50 * 60;
const REQUEST_TIMEOUT_MS = 10_000;
const EXPIRATION_SECONDS = 24 * 60 * 60;
export const APNS_MAX_PAYLOAD_BYTES = 4096;
const MAX_PARALLEL_REQUESTS = 100;
const DEVICE_TOKEN = /^[0-9a-f]{64,}$/i;
const UNREGISTERED_REASONS = new Set(["BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic"]);
const PROVIDER_TOKEN_REASONS = new Set(["ExpiredProviderToken", "InvalidProviderToken"]);

// ---------------------------------------------------------------- config

function normalizePrivateKey(raw: string): string {
  let key = raw.trim();
  // A value pasted with its surrounding quotes.
  if (
    key.length >= 2 &&
    ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'")))
  ) {
    key = key.slice(1, -1).trim();
  }
  key = key.replace(/\\r/g, "").replace(/\\n/g, "\n").replace(/\r\n?/g, "\n").trim();
  // Just the base64 body, without the BEGIN/END lines.
  if (!key.includes("-----BEGIN")) {
    const body = key.replace(/\s+/g, "");
    const lines = body.match(/.{1,64}/g) ?? [];
    key = ["-----BEGIN PRIVATE KEY-----", ...lines, "-----END PRIVATE KEY-----"].join("\n");
  }
  return key + "\n";
}

/**
 * Reads the APNs settings from the environment. Returns null when push isn't
 * configured (any required var missing) or a value is malformed -- the latter
 * is logged by name, never by value.
 */
export function apnsConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): ApnsConfig | null {
  const keyId = env.APNS_KEY_ID?.trim();
  const teamId = env.APPLE_TEAM_ID?.trim();
  const rawKey = env.APNS_PRIVATE_KEY;
  if (!keyId || !teamId || !rawKey?.trim()) return null;

  if (!/^[A-Z0-9]{10}$/i.test(keyId)) {
    console.error("APNs: APNS_KEY_ID should be 10 letters/digits; push disabled");
    return null;
  }
  if (!/^[A-Z0-9]{10}$/i.test(teamId)) {
    console.error("APNs: APPLE_TEAM_ID should be 10 letters/digits; push disabled");
    return null;
  }

  const privateKey = normalizePrivateKey(rawKey);
  try {
    const key = createPrivateKey(privateKey);
    if (key.asymmetricKeyType !== "ec") throw new Error("not an EC key");
  } catch {
    console.error("APNs: APNS_PRIVATE_KEY isn't a readable .p8 (EC P-256) key; push disabled");
    return null;
  }

  const hostSetting = env.APNS_HOST?.trim().toLowerCase();
  let environment: ApnsEnvironment = "production";
  if (hostSetting === "sandbox" || hostSetting === "development") environment = "sandbox";
  else if (hostSetting && hostSetting !== "production") {
    console.warn(`APNs: unknown APNS_HOST "${hostSetting}", using production`);
  }

  return {
    keyId,
    teamId,
    privateKey,
    topic: env.APNS_TOPIC?.trim() || DEFAULT_TOPIC,
    environment,
    origin: `https://${HOSTS[environment]}`,
  };
}

// ---------------------------------------------------------------- provider token

let cachedToken: {
  token: string;
  issuedAt: number;
  keyId: string;
  teamId: string;
  privateKey: string;
} | null = null;
let cachedKeyObject: { pem: string; key: KeyObject } | null = null;

function keyObjectFor(pem: string): KeyObject {
  if (cachedKeyObject?.pem !== pem) cachedKeyObject = { pem, key: createPrivateKey(pem) };
  return cachedKeyObject.key;
}

/** Forget the cached provider token (after Apple rejects it, and in tests). */
export function resetProviderTokenCache() {
  cachedToken = null;
}

/**
 * The ES256 JWT Apple wants in `authorization: bearer`. Reused for 50 minutes:
 * Apple refuses tokens older than 60 minutes and throttles (TooManyProviderTokenUpdates)
 * providers that mint new ones more often than every 20.
 */
export function buildProviderToken(
  config: Pick<ApnsConfig, "keyId" | "teamId" | "privateKey">,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string {
  const cached = cachedToken;
  if (
    cached &&
    cached.keyId === config.keyId &&
    cached.teamId === config.teamId &&
    cached.privateKey === config.privateKey &&
    nowSeconds >= cached.issuedAt &&
    nowSeconds - cached.issuedAt < TOKEN_REUSE_SECONDS
  ) {
    return cached.token;
  }

  const iat = Math.floor(nowSeconds);
  const header = base64url(JSON.stringify({ alg: "ES256", kid: config.keyId }));
  const claims = base64url(JSON.stringify({ iss: config.teamId, iat }));
  const signingInput = `${header}.${claims}`;
  const signature = sign("sha256", Buffer.from(signingInput), {
    key: keyObjectFor(config.privateKey),
    dsaEncoding: "ieee-p1363",
  });
  const token = `${signingInput}.${signature.toString("base64url")}`;
  cachedToken = {
    token,
    issuedAt: iat,
    keyId: config.keyId,
    teamId: config.teamId,
    privateKey: config.privateKey,
  };
  return token;
}

function base64url(text: string) {
  return Buffer.from(text, "utf8").toString("base64url");
}

// ---------------------------------------------------------------- payload

export class ApnsPayloadTooLargeError extends Error {
  constructor(bytes: number) {
    super(`APNs payload is ${bytes} bytes even with the text cut (max ${APNS_MAX_PAYLOAD_BYTES})`);
    this.name = "ApnsPayloadTooLargeError";
  }
}

function payloadBytes(payload: ApnsPayload) {
  return Buffer.byteLength(JSON.stringify(payload), "utf8");
}

/**
 * Cuts `field` of the alert (by whole code points, ending in "…") until the
 * payload fits. Returns false when even an empty string doesn't fit.
 */
function shrinkAlertField(payload: ApnsPayload, field: "title" | "body"): boolean {
  const chars = Array.from(payload.aps.alert[field]);
  const withLength = (n: number) => {
    payload.aps.alert[field] =
      n >= chars.length ? chars.join("") : chars.slice(0, n).join("") + "…";
  };
  withLength(0);
  if (payloadBytes(payload) > APNS_MAX_PAYLOAD_BYTES) {
    payload.aps.alert[field] = "";
    return false;
  }
  // Longest prefix that fits.
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    withLength(mid);
    if (payloadBytes(payload) <= APNS_MAX_PAYLOAD_BYTES) lo = mid;
    else hi = mid - 1;
  }
  withLength(lo);
  return true;
}

/**
 * The JSON body for an alert push. The deep link goes in top-level `url`
 * because the app's pushNotificationActionPerformed handler reads
 * notification.data.url (same key on Android). The whole payload is capped at
 * 4096 bytes: the body is shortened first, then the title; if `data` alone is
 * too big this throws ApnsPayloadTooLargeError.
 */
export function buildApnsPayload(notification: ApnsNotification): ApnsPayload {
  const { title, body, url, badge, threadId, data } = notification;
  const aps: ApnsPayload["aps"] = { alert: { title, body }, sound: "default" };
  if (threadId) aps["thread-id"] = threadId;
  if (typeof badge === "number" && Number.isFinite(badge) && badge >= 0) {
    aps.badge = Math.floor(badge);
  }

  const extra: Record<string, unknown> = { ...data };
  delete extra.aps;
  delete extra.url;
  const payload: ApnsPayload = { aps, ...extra };
  if (url) payload.url = url;

  if (payloadBytes(payload) <= APNS_MAX_PAYLOAD_BYTES) return payload;
  if (shrinkAlertField(payload, "body")) return payload;
  if (shrinkAlertField(payload, "title")) return payload;
  throw new ApnsPayloadTooLargeError(payloadBytes(payload));
}

// ---------------------------------------------------------------- send

function failure(token: string, reason: string, status = 0, unregistered = false): ApnsResult {
  return { token, ok: false, status, reason, unregistered };
}

/**
 * Sends one alert to each device token over a single HTTP/2 connection
 * (requests in parallel) and returns one result per input token, in order.
 * Never throws for per-token problems; check `ok` / `unregistered`.
 */
export async function sendApns(
  deviceTokens: string[],
  notification: ApnsNotification,
  config: ApnsConfig | null = apnsConfigFromEnv(),
): Promise<ApnsResult[]> {
  if (!config) return deviceTokens.map((t) => failure(t, "NotConfigured"));

  let body: string;
  try {
    body = JSON.stringify(buildApnsPayload(notification));
  } catch (error) {
    const reason = error instanceof ApnsPayloadTooLargeError ? "PayloadTooLarge" : "BadPayload";
    return deviceTokens.map((t) => failure(t, reason));
  }

  // Valid tokens, lower-cased and de-duplicated; invalid ones never leave here.
  const byHex = new Map<string, ApnsResult | null>();
  for (const token of deviceTokens) {
    const hex = token.trim();
    if (DEVICE_TOKEN.test(hex)) byHex.set(hex.toLowerCase(), null);
  }
  if (byHex.size === 0) {
    return deviceTokens.map((t) => failure(t, "InvalidTokenFormat"));
  }

  let authorization: string;
  try {
    authorization = `bearer ${buildProviderToken(config)}`;
  } catch {
    console.error("APNs: couldn't sign the provider token");
    return deviceTokens.map((t) =>
      DEVICE_TOKEN.test(t.trim())
        ? failure(t, "ProviderTokenError")
        : failure(t, "InvalidTokenFormat"),
    );
  }

  const expiration = String(Math.floor(Date.now() / 1000) + EXPIRATION_SECONDS);
  const session = connect(config.origin);
  let sessionError: Error | null = null;
  session.on("error", (error) => {
    sessionError = error;
    console.error("APNs connection error:", error.message);
  });

  try {
    const hexTokens = [...byHex.keys()];
    let next = 0;
    const worker = async () => {
      while (next < hexTokens.length) {
        const hex = hexTokens[next++];
        byHex.set(
          hex,
          await sendOne(session, config, hex, body, authorization, expiration, () => sessionError),
        );
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(MAX_PARALLEL_REQUESTS, hexTokens.length) }, worker),
    );
  } finally {
    closeSession(session);
  }

  const results = deviceTokens.map((token) => {
    const hex = token.trim();
    const sent = DEVICE_TOKEN.test(hex) ? byHex.get(hex.toLowerCase()) : null;
    return sent ? { ...sent, token } : failure(token, "InvalidTokenFormat");
  });
  if (results.some((r) => r.reason && PROVIDER_TOKEN_REASONS.has(r.reason))) {
    // Mint a fresh token next time instead of reusing a rejected one.
    resetProviderTokenCache();
  }
  return results;
}

function sendOne(
  session: ClientHttp2Session,
  config: ApnsConfig,
  hex: string,
  body: string,
  authorization: string,
  expiration: string,
  sessionError: () => Error | null,
): Promise<ApnsResult> {
  return new Promise((resolve) => {
    let settled = false;
    let status = 0;
    let responseBody = "";
    const finish = (result: ApnsResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      finish(failure(hex, "Timeout"));
      if (!req.closed) req.close(http2Constants.NGHTTP2_CANCEL);
    }, REQUEST_TIMEOUT_MS);

    const existing = sessionError();
    if (existing || session.destroyed) {
      clearTimeout(timer);
      settled = true;
      resolve(failure(hex, `ConnectionError: ${existing?.message ?? "session closed"}`));
      return;
    }

    const req = session.request({
      ":method": "POST",
      ":path": `/3/device/${hex}`,
      authorization,
      "apns-topic": config.topic,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": expiration,
      "content-type": "application/json",
    });
    req.setEncoding("utf8");
    req.on("response", (headers) => {
      status = Number(headers[":status"]) || 0;
    });
    req.on("data", (chunk: string) => {
      responseBody += chunk;
    });
    req.on("end", () => {
      if (status === 200) {
        finish({ token: hex, ok: true, status, unregistered: false });
        return;
      }
      let reason: string | undefined;
      try {
        const parsed = JSON.parse(responseBody) as { reason?: unknown };
        if (typeof parsed.reason === "string") reason = parsed.reason;
      } catch {
        // Not JSON; fall back to the status below.
      }
      reason ??= status ? `HTTP ${status}` : "NoResponse";
      finish({
        token: hex,
        ok: false,
        status,
        reason,
        unregistered: status === 410 || UNREGISTERED_REASONS.has(reason),
      });
    });
    req.on("error", (error: Error) => {
      finish(failure(hex, `ConnectionError: ${sessionError()?.message ?? error.message}`, status));
    });
    req.on("close", () => {
      // A stream reset without 'end' or 'error' (e.g. the session went away).
      finish(
        failure(hex, `ConnectionError: ${sessionError()?.message ?? "stream closed"}`, status),
      );
    });
    req.end(body);
  });
}

function closeSession(session: ClientHttp2Session) {
  if (session.destroyed) return;
  // Graceful GOAWAY; force it shut if Apple doesn't let go promptly so a
  // serverless function isn't held open.
  const force = setTimeout(() => {
    if (!session.destroyed) session.destroy();
  }, 1000);
  force.unref?.();
  session.close(() => clearTimeout(force));
}

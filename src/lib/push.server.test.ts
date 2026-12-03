import { describe, expect, test } from "bun:test";
import {
  fcmMessage,
  isDeadToken,
  jwtClaims,
  messagePreview,
  parseServiceAccount,
} from "./push.server";

const account = {
  project_id: "oakmonte-test",
  client_email: "push@oakmonte-test.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
};

describe("parseServiceAccount", () => {
  test("raw JSON", () => {
    expect(parseServiceAccount(JSON.stringify(account))?.project_id).toBe("oakmonte-test");
  });
  test("base64 of the JSON", () => {
    const b64 = Buffer.from(JSON.stringify(account)).toString("base64");
    expect(parseServiceAccount(b64)?.client_email).toBe(account.client_email);
  });
  test("escaped newlines in the key become real ones", () => {
    const escaped = JSON.stringify({ ...account, private_key: "a\\nb" });
    expect(parseServiceAccount(escaped)?.private_key).toBe("a\nb");
  });
  test("unset or broken is null", () => {
    expect(parseServiceAccount(undefined)).toBeNull();
    expect(parseServiceAccount("")).toBeNull();
    expect(parseServiceAccount("{not json")).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ project_id: "x" }))).toBeNull();
  });
});

describe("fcmMessage", () => {
  test("carries the deep link in data and the channel for Android", () => {
    const body = fcmMessage("tok", {
      title: "New order",
      body: "2 items · ₦12,000",
      url: "/store/orders/abc",
      kind: "order",
      channel: "orders",
    });
    expect(body.message.token).toBe("tok");
    expect(body.message.data).toEqual({ url: "/store/orders/abc", kind: "order" });
    expect(body.message.android.notification.channel_id).toBe("orders");
    expect(body.message.android.notification.icon).toBe("ic_stat_oakmonte");
  });
});

describe("jwtClaims", () => {
  test("FCM scope, Google's token endpoint, one hour", () => {
    const claims = jwtClaims(account, 1000);
    expect(claims.iss).toBe(account.client_email);
    expect(claims.scope).toBe("https://www.googleapis.com/auth/firebase.messaging");
    expect(claims.aud).toBe("https://oauth2.googleapis.com/token");
    expect(claims.exp - claims.iat).toBe(3600);
  });
});

describe("isDeadToken", () => {
  test("unregistered and not-found tokens are dead", () => {
    expect(isDeadToken(404, "")).toBe(true);
    expect(isDeadToken(400, '{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}')).toBe(true);
    expect(
      isDeadToken(
        400,
        '{"error":{"status":"INVALID_ARGUMENT","message":"bad registration token"}}',
      ),
    ).toBe(true);
  });
  test("server trouble is not", () => {
    expect(isDeadToken(500, "INTERNAL")).toBe(false);
    expect(isDeadToken(429, "QUOTA_EXCEEDED")).toBe(false);
  });
});

describe("messagePreview", () => {
  test("media kinds and long text", () => {
    expect(messagePreview("image", null)).toBe("Photo");
    expect(messagePreview("audio", null)).toBe("Voice note");
    expect(messagePreview("text", "  hello\n there ")).toBe("hello there");
    expect(messagePreview("text", "x".repeat(150))).toHaveLength(100);
  });
});

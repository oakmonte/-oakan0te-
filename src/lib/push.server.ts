// Push notifications to the Android/iOS app: a new order for the seller, a new
// message for whoever is on the other end of a chat. Server-only.
//
// Android goes through Firebase Cloud Messaging (HTTP v1), authorised with a
// service account: FCM_SERVICE_ACCOUNT on Vercel holds that account's JSON
// key (as-is, or base64 of it). iOS goes straight to Apple (push-apns.server.ts).
// Unset credentials make this a no-op, so the website deploys and runs the
// same with or without push configured.
//
// Nothing here may break or slow what triggered it: every entry point catches
// its own errors, and callers cap the wait (withTimeout).

import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { sendApns } from "@/lib/push-apns.server";

export type PushMessage = {
  title: string;
  body: string;
  /** Same-origin path the app opens when the notification is tapped. */
  url: string;
  kind: "order" | "message" | "support";
  /** Android notification channel, created by the app (src/lib/native/push.ts). */
  channel: "orders" | "messages";
};

type ServiceAccount = { project_id: string; client_email: string; private_key: string };

/** FCM_SERVICE_ACCOUNT as stored on Vercel: the JSON key, or base64 of it. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  if (!raw?.trim()) return null;
  const text = raw.trim().startsWith("{")
    ? raw
    : Buffer.from(raw.trim(), "base64").toString("utf8");
  try {
    const json = JSON.parse(text) as Partial<ServiceAccount>;
    if (!json.project_id || !json.client_email || !json.private_key) return null;
    return {
      project_id: json.project_id,
      client_email: json.client_email,
      // Pasted keys sometimes arrive with literal "\n" instead of newlines.
      private_key: json.private_key.replace(/\\n/g, "\n"),
    };
  } catch {
    return null;
  }
}

/** The FCM v1 request body for one device. */
export function fcmMessage(token: string, message: PushMessage) {
  return {
    message: {
      token,
      notification: { title: message.title, body: message.body },
      data: { url: message.url, kind: message.kind },
      android: {
        priority: "high",
        notification: {
          channel_id: message.channel,
          icon: "ic_stat_oakmonte",
          color: "#000000",
        },
      },
    },
  };
}

function base64url(input: ArrayBuffer | Uint8Array | string): string {
  const buffer =
    typeof input === "string" ? Buffer.from(input, "utf8") : Buffer.from(input as ArrayBuffer);
  return buffer.toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** Claims of the service-account JWT exchanged for an access token. */
export function jwtClaims(account: ServiceAccount, nowSeconds: number) {
  return {
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  };
}

async function signedJwt(account: ServiceAccount): Promise<string> {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify(jwtClaims(account, Math.floor(Date.now() / 1000))));
  const pem = account.private_key
    .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s+/g, "")
    .trim();
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Buffer.from(pem, "base64"),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(`${header}.${claims}`),
  );
  return `${header}.${claims}.${base64url(signature)}`;
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function accessToken(account: ServiceAccount): Promise<string> {
  if (cachedToken && cachedToken.expiresAt - 5 * 60_000 > Date.now()) return cachedToken.value;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: await signedJwt(account),
    }),
  });
  if (!response.ok) throw new Error(`FCM auth failed: ${response.status}`);
  const json = (await response.json()) as { access_token: string; expires_in: number };
  cachedToken = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}

/** Whether FCM's answer means this token will never work again. */
export function isDeadToken(status: number, body: string): boolean {
  if (status === 404 || body.includes("UNREGISTERED")) return true;
  return status === 400 && body.includes("INVALID_ARGUMENT") && /token/i.test(body);
}

let warnedUnconfigured = false;

async function sendFcm(
  token: string,
  message: PushMessage,
): Promise<"ok" | "invalid-token" | "error"> {
  const account = parseServiceAccount(process.env.FCM_SERVICE_ACCOUNT);
  if (!account) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.warn("push: FCM_SERVICE_ACCOUNT is not set; Android devices get no pushes");
    }
    return "error";
  }
  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await accessToken(account)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(fcmMessage(token, message)),
    },
  );
  if (response.ok) return "ok";
  const text = await response.text();
  if (isDeadToken(response.status, text)) return "invalid-token";
  console.error("push: FCM send failed", response.status, text.slice(0, 300));
  return "error";
}

type DeviceRow = { id: string; token: string; platform: "android" | "ios" };

/** Sends to every phone signed in as this user. Never throws. */
export async function sendToUser(userId: string, message: PushMessage): Promise<void> {
  try {
    const { data } = await supabaseAdmin
      .from("push_devices")
      .select("id, token, platform")
      .eq("user_id", userId);
    const devices = (data ?? []) as DeviceRow[];
    await Promise.all(
      devices.map(async (device) => {
        const result =
          device.platform === "ios"
            ? await sendApns(device.token, message)
            : await sendFcm(device.token, message);
        if (result === "invalid-token") {
          await supabaseAdmin.from("push_devices").delete().eq("id", device.id);
        }
      }),
    );
  } catch (err) {
    console.error("push: send failed", err);
  }
}

/** Resolves when `work` does or after `ms`, whichever is first; never rejects.
 *  For callers whose own response must not wait on Google or Apple. */
export function withTimeout(work: Promise<unknown>, ms = 2000): Promise<void> {
  return Promise.race([
    work.then(
      () => undefined,
      (err) => console.error("push:", err),
    ),
    new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ]);
}

function naira(kobo: number): string {
  return `₦${Math.round(kobo / 100).toLocaleString("en-NG")}`;
}

/** "Photo", "Voice note", or the start of the text. */
export function messagePreview(kind: string, body: string | null): string {
  if (kind === "image") return "Photo";
  if (kind === "audio") return "Voice note";
  const text = (body ?? "").replace(/\s+/g, " ").trim();
  return text.length > 100 ? `${text.slice(0, 99)}…` : text || "New message";
}

/** Whose store it is, and its name when they have others to mix it up with. */
async function sellerOf(storeId: string): Promise<{ ownerId: string; label: string } | null> {
  const { data: store } = await supabaseAdmin
    .from("stores")
    .select("owner_id, brand_name")
    .eq("id", storeId)
    .maybeSingle();
  if (!store?.owner_id) return null;
  const { count } = await supabaseAdmin
    .from("stores")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", store.owner_id);
  return {
    ownerId: store.owner_id,
    label: (count ?? 0) > 1 && store.brand_name ? ` · ${store.brand_name}` : "",
  };
}

/** The seller hears about an order the moment it is paid. */
export async function notifyNewOrder(orderId: string): Promise<void> {
  try {
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id, store_id, total_kobo")
      .eq("id", orderId)
      .maybeSingle();
    // A deleted store's order has no seller to tell.
    if (!order?.store_id) return;
    const [seller, { count }] = await Promise.all([
      sellerOf(order.store_id),
      supabaseAdmin
        .from("order_items")
        .select("id", { count: "exact", head: true })
        .eq("order_id", orderId),
    ]);
    if (!seller) return;
    const items = count ?? 0;
    await sendToUser(seller.ownerId, {
      title: `New order${seller.label}`,
      body: `${items === 1 ? "1 item" : `${items} items`} · ${naira(order.total_kobo)}`,
      url: `/store/orders/${orderId}`,
      kind: "order",
      channel: "orders",
    });
  } catch (err) {
    console.error("push: new order notification failed", err);
  }
}

/** The seller hears when the courier cancels: the order is back with them to
 *  book again, deliver themselves, or decline (which refunds the buyer). */
export async function notifyCourierCancelled(orderId: string): Promise<void> {
  try {
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("store_id")
      .eq("id", orderId)
      .maybeSingle();
    if (!order?.store_id) return;
    const seller = await sellerOf(order.store_id);
    if (!seller) return;
    await sendToUser(seller.ownerId, {
      title: `Courier cancelled${seller.label}`,
      body: "The delivery was cancelled. Book it again, deliver it yourself, or decline the order.",
      url: `/store/orders/${orderId}`,
      kind: "order",
      channel: "orders",
    });
  } catch (err) {
    console.error("push: courier cancelled notification failed", err);
  }
}

/** The seller hears when the buyer reports a problem, or their bank disputes
 *  the payment: the payout waits until it's sorted out. */
export async function notifyProblemReported(orderId: string, bank = false): Promise<void> {
  try {
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("store_id")
      .eq("id", orderId)
      .maybeSingle();
    if (!order?.store_id) return;
    const { data: store } = await supabaseAdmin
      .from("stores")
      .select("owner_id")
      .eq("id", order.store_id)
      .maybeSingle();
    if (!store?.owner_id) return;
    await sendToUser(store.owner_id, {
      title: bank ? "Payment disputed" : "Problem reported",
      body: bank
        ? "The buyer's bank is disputing this payment. If you haven't sent the order, don't yet. Your payout waits until it's sorted."
        : "The buyer reported a problem with their order. Your payout waits until it's sorted.",
      url: `/store/orders/${orderId}`,
      kind: "order",
      channel: "orders",
    });
  } catch (err) {
    console.error("push: problem reported notification failed", err);
  }
}

/** The seller of a paid order, by store owner; null when there's none. */
async function orderSeller(orderId: string): Promise<string | null> {
  const { data: order } = await supabaseAdmin
    .from("orders")
    .select("store_id")
    .eq("id", orderId)
    .maybeSingle();
  if (!order?.store_id) return null;
  const { data: store } = await supabaseAdmin
    .from("stores")
    .select("owner_id")
    .eq("id", order.store_id)
    .maybeSingle();
  return store?.owner_id ?? null;
}

/** A paid order still not sent (unsent-orders.ts): the day-2 and day-4 reminder. */
export async function notifyUnsentReminder(orderId: string, days: number): Promise<void> {
  try {
    const owner = await orderSeller(orderId);
    if (!owner) return;
    await sendToUser(owner, {
      title: days >= 4 ? "A buyer is still waiting" : "Paid order waiting",
      body:
        days >= 4
          ? `Paid ${days} days ago and not sent yet. Send it today, or decline it so the buyer gets their money back.`
          : `Paid ${days} days ago. Send it, or decline it so the buyer gets their money back.`,
      url: `/store/orders/${orderId}`,
      kind: "order",
      channel: "orders",
    });
  } catch (err) {
    console.error("push: unsent reminder failed", err);
  }
}

/** An order was paid for more units than were in stock (two buyers at once). */
export async function notifyOversold(orderId: string): Promise<void> {
  try {
    const owner = await orderSeller(orderId);
    if (!owner) return;
    await sendToUser(owner, {
      title: "Check your stock",
      body: "This order was paid for more than you had left. Send it if you can, or decline it so the buyer gets their money back.",
      url: `/store/orders/${orderId}`,
      kind: "order",
      channel: "orders",
    });
  } catch (err) {
    console.error("push: oversold notification failed", err);
  }
}

/** The buyer of an unsent order asked Oakmonte for their money back. */
export async function notifyRefundRequested(orderId: string): Promise<void> {
  try {
    const owner = await orderSeller(orderId);
    if (!owner) return;
    await sendToUser(owner, {
      title: "Buyer asked for a refund",
      body: "Their order hasn't been sent. Send it now, or Oakmonte may refund them.",
      url: `/store/orders/${orderId}`,
      kind: "order",
      channel: "orders",
    });
  } catch (err) {
    console.error("push: refund requested notification failed", err);
  }
}

/** Everyone else in the chat hears about a new message, unless they muted it. */
export async function notifyNewMessage(input: {
  conversationId: string;
  senderId: string;
  kind: string;
  body: string | null;
}): Promise<void> {
  try {
    const [{ data: members }, { data: sender }] = await Promise.all([
      supabaseAdmin
        .from("conversation_members")
        .select("user_id, muted")
        .eq("conversation_id", input.conversationId),
      supabaseAdmin
        .from("profiles")
        .select("display_name, personal_username")
        .eq("id", input.senderId)
        .maybeSingle(),
    ]);
    const recipients = ((members ?? []) as { user_id: string; muted: boolean }[]).filter(
      (m) => m.user_id !== input.senderId && !m.muted,
    );
    if (recipients.length === 0) return;
    const title = sender?.display_name?.trim() || sender?.personal_username || "New message";
    await Promise.all(
      recipients.map((m) =>
        sendToUser(m.user_id, {
          title,
          body: messagePreview(input.kind, input.body),
          url: `/messages/${input.conversationId}`,
          kind: "message",
          channel: "messages",
        }),
      ),
    );
  } catch (err) {
    console.error("push: new message notification failed", err);
  }
}

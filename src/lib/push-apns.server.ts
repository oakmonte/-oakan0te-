// Push to iPhones, straight to Apple (APNs), no Firebase on iOS.
//
// The dispatcher (push.server.ts) calls this for every 'ios' row in
// push_devices and deletes the row on "invalid-token". The sending itself --
// .p8 token auth over HTTP/2, payload shape, dead-token detection -- is in
// apns.server.ts. Until APNS_KEY_ID, APPLE_TEAM_ID and APNS_PRIVATE_KEY are
// set in Vercel this answers "error" without sending (and says so once).

import { sendApns as sendToApple } from "@/lib/apns.server";

export type ApnsMessage = { title: string; body: string; url: string; kind: string };

export async function sendApns(
  token: string,
  message: ApnsMessage,
): Promise<"ok" | "invalid-token" | "error"> {
  const [result] = await sendToApple([token], {
    title: message.title,
    body: message.body,
    url: message.url,
    // Groups a conversation's or the orders' notifications together.
    threadId: message.kind,
    data: { kind: message.kind },
  });
  if (!result) return "error";
  if (result.ok) return "ok";
  if (result.unregistered || result.reason === "InvalidTokenFormat") return "invalid-token";
  return "error";
}

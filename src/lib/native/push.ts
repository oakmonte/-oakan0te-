// Push notifications in the Android/iOS app: new orders for sellers, new
// messages for anyone with a chat. The server half is src/lib/push.server.ts;
// this side gets the phone a push token, tells the server which account it
// belongs to (POST /api/push/devices), and opens the right screen when a
// notification is tapped.
//
// App only, imported dynamically (src/lib/native/app.ts, src/lib/auth.ts,
// SellerWelcomeTour). No top-level side effects.
//
// Who is asked for permission: a signed-in seller (owns a store), once per
// install, right after sign-in -- order alerts are the reason a seller has the
// app. Anyone else is asked only from a switch they tap (enableNativePush).
// Anonymous storefront accounts are never registered.

import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { authedFetch } from "@/lib/authed-fetch";
import { nativePlatform } from "./platform";

const TOKEN_KEY = "oak-push-token";
const ASKED_KEY = "oak-push-asked";

type Permission = "granted" | "denied" | "prompt";

async function plugin() {
  return (await import("@capacitor/push-notifications")).PushNotifications;
}

function normalise(state: string): Permission {
  if (state === "granted") return "granted";
  if (state === "denied") return "denied";
  return "prompt";
}

export async function nativePushPermission(): Promise<Permission> {
  const push = await plugin();
  return normalise((await push.checkPermissions()).receive);
}

/** Asks (Android 13+ shows the system dialog) and registers if allowed. */
export async function enableNativePush(): Promise<"granted" | "denied"> {
  const push = await plugin();
  const result = normalise((await push.requestPermissions()).receive);
  try {
    localStorage.setItem(ASKED_KEY, "1");
  } catch {
    // Storage blocked: we may ask again, nothing worse.
  }
  if (result !== "granted") return "denied";
  await push.register();
  return "granted";
}

/** Drops this phone's registration while the session can still authorise
 *  it. Sign-out calls this first; never throws. */
export async function forgetPushDevice(): Promise<void> {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) return;
    await authedFetch("/api/push/devices", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    localStorage.removeItem(TOKEN_KEY);
  } catch (err) {
    console.error("push: forget device failed", err);
  }
}

async function sendToken(token: string): Promise<void> {
  const platform = nativePlatform();
  if (!platform) return;
  const response = await authedFetch("/api/push/devices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, platform }),
  });
  if (response.ok) localStorage.setItem(TOKEN_KEY, token);
  else console.error("push: register failed", response.status);
}

async function ownsStore(userId: string): Promise<boolean> {
  const { count, error } = await supabase
    .from("stores")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", userId);
  return !error && !!count;
}

function isAppPath(url: unknown): url is string {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//");
}

export async function startNativePush(navigate: (path: string) => void): Promise<() => void> {
  const push = await plugin();
  const handles: Array<{ remove: () => Promise<void> }> = [];

  if (nativePlatform() === "android") {
    // Must match the channel ids the server sends (push.server.ts) and the
    // manifest's default. Re-creating an existing channel is harmless.
    await Promise.all([
      push.createChannel({
        id: "orders",
        name: "New orders",
        description: "When a customer pays for an order",
        importance: 5,
        visibility: 1,
        vibration: true,
      }),
      push.createChannel({
        id: "messages",
        name: "Messages",
        description: "New messages from customers",
        importance: 4,
        visibility: 0,
        vibration: true,
      }),
    ]).catch((err) => console.error("push: channels failed", err));
  }

  handles.push(
    await push.addListener("registration", ({ value }) => {
      void sendToken(value).catch((err) => console.error("push: register failed", err));
    }),
    await push.addListener("registrationError", (err) => {
      console.error("push: registration error", err);
    }),
    // A notification arriving while the app is open: Android shows nothing on
    // its own then, so say it in the app.
    await push.addListener("pushNotificationReceived", (notification) => {
      const url = notification.data?.url;
      void import("sonner").then(({ toast }) =>
        toast(notification.title ?? "Oakmonte", {
          description: notification.body,
          action: isAppPath(url) ? { label: "View", onClick: () => navigate(url) } : undefined,
        }),
      );
    }),
    await push.addListener("pushNotificationActionPerformed", ({ notification }) => {
      const url = notification.data?.url;
      if (isAppPath(url)) navigate(url);
    }),
  );

  // supabase-js reports several auth events as a page starts; one sync per
  // signed-in user is enough.
  let syncedFor: string | null = null;
  const sync = async (session: Session | null) => {
    const user = session?.user;
    if (!user || user.is_anonymous) {
      syncedFor = null;
      return;
    }
    if (syncedFor === user.id) return;
    syncedFor = user.id;
    const permission = await nativePushPermission();
    if (permission === "granted") {
      await push.register();
      return;
    }
    if (permission === "prompt" && !localStorage.getItem(ASKED_KEY) && (await ownsStore(user.id))) {
      await enableNativePush();
    }
  };
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    // Out of the auth callback: supabase-js deadlocks if a listener awaits
    // another auth call inside it.
    setTimeout(() => {
      void sync(session).catch((err) => console.error("push: sync failed", err));
    }, 0);
  });

  return () => {
    data.subscription.unsubscribe();
    for (const handle of handles) void handle.remove();
  };
}

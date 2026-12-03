// Sign in with Apple inside the iOS app: the system sheet with Face ID, not
// Apple's web page in a browser.
//
// The iOS app ships a native plugin for it (ios/App/App/AppleSignInPlugin.swift,
// registered as "AppleSignIn"). This file reaches it through the bridge that
// Capacitor injects as window.Capacitor, so it imports nothing native and the
// website's bundle is unchanged. Everywhere else -- browsers, Android, an older
// iOS build without the plugin -- canUseNativeAppleSignIn() is false and
// signInWithApple() keeps its web flow.
//
// The token's audience is the app's bundle id, store.oakmonte.app. Supabase's
// Apple provider must list it under Client IDs next to the web Services ID
// (store.oakmonte.web), or Supabase rejects the token. Both have to live in the
// same Apple team as the website's sign-in, or someone who signed in with
// Apple on the website gets a new, empty account in the app.

import { supabase } from "@/lib/integrations/my-supabase/client";

type AppleCredential = {
  identityToken: string;
  user: string;
  authorizationCode?: string;
  email?: string;
  givenName?: string;
  familyName?: string;
};

type AppleSignInPlugin = {
  authorize(options: { nonce: string }): Promise<AppleCredential>;
};

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  isPluginAvailable?: (name: string) => boolean;
  registerPlugin?: <T>(name: string) => T;
};

const PLUGIN = "AppleSignIn";

function capacitor(): CapacitorGlobal | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

/** True only inside an iOS app build that has the native plugin. */
export function canUseNativeAppleSignIn(): boolean {
  const cap = capacitor();
  return (
    cap?.isNativePlatform?.() === true &&
    cap.getPlatform?.() === "ios" &&
    cap.isPluginAvailable?.(PLUGIN) === true &&
    typeof cap.registerPlugin === "function"
  );
}

function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The plugin's rejection codes (AppleSignInPlugin.swift), as the person sees them. */
export function appleErrorMessage(code: string | undefined): string | null {
  if (code === "CANCELED") return null; // They closed the sheet: say nothing.
  return "Sign in with Apple didn't complete. Please try again.";
}

/** Apple sends a name only on the very first authorization, so keep it if it
 *  came and the account has none yet. A failure here never fails sign-in. */
async function keepFirstName(credential: AppleCredential): Promise<void> {
  const fullName = [credential.givenName, credential.familyName].filter(Boolean).join(" ").trim();
  if (!fullName) return;
  try {
    const { data } = await supabase.auth.getUser();
    if (data.user?.user_metadata?.full_name) return;
    await supabase.auth.updateUser({ data: { full_name: fullName } });
  } catch {
    // The username flow falls back without it.
  }
}

/** Runs the native sheet and signs in to Supabase with its token. `userId` is
 *  set on success; both fields are null when the person cancelled. */
export async function signInWithAppleNative(): Promise<{
  userId: string | null;
  error: Error | null;
}> {
  const cap = capacitor();
  if (!cap?.registerPlugin) {
    return { userId: null, error: new Error("Sign in with Apple isn't available here.") };
  }
  const plugin = cap.registerPlugin<AppleSignInPlugin>(PLUGIN);
  const nonce = randomNonce();

  let credential: AppleCredential;
  try {
    credential = await plugin.authorize({ nonce });
  } catch (err) {
    const message = appleErrorMessage((err as { code?: string })?.code);
    return { userId: null, error: message ? new Error(message) : null };
  }

  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: "apple",
    token: credential.identityToken,
    nonce,
  });
  if (error || !data.user) {
    return { userId: null, error: new Error("Could not complete sign-in. Please try again.") };
  }
  await keepFirstName(credential);
  return { userId: data.user.id, error: null };
}

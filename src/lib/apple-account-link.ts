import { supabase } from "@/lib/integrations/my-supabase/client";
import { forgetBuyerReturn } from "@/lib/oauth-shared";

const ACCOUNT_KEY = "oak-apple-link-account";
export const APPLE_LINK_PARAM = "link-apple";

export async function startAppleAccountLink(accountId: string) {
  const active = await supabase.auth.getUser();
  if (active.error || active.data.user?.id !== accountId) {
    throw new Error("Your Oakmonte account changed. Reopen settings and try again.");
  }

  forgetBuyerReturn();
  const redirect = new URL("/auth/callback", window.location.origin);
  redirect.searchParams.set(APPLE_LINK_PARAM, "1");

  const { data, error } = await supabase.auth.linkIdentity({
    provider: "apple",
    options: { redirectTo: redirect.toString(), skipBrowserRedirect: true },
  });
  if (error) throw error;
  if (!data.url) throw new Error("Apple did not return a sign-in link.");

  sessionStorage.setItem(ACCOUNT_KEY, accountId);
  window.location.assign(data.url);
}

export async function finishAppleAccountLink(returnUrl: URL): Promise<boolean> {
  try {
    const expectedAccount = sessionStorage.getItem(ACCOUNT_KEY);
    if (
      !expectedAccount ||
      !returnUrl.searchParams.has("code") ||
      returnUrl.searchParams.has("error")
    ) {
      return false;
    }

    // The PKCE exchange finishes when the auth client initializes. Read the
    // resulting user from Auth so an old session alone cannot count as a link.
    const { data, error } = await supabase.auth.getUser();
    return (
      !error &&
      data.user?.id === expectedAccount &&
      data.user.identities?.some((identity) => identity.provider === "apple") === true
    );
  } catch {
    return false;
  }
}

export function clearAppleAccountLink() {
  try {
    sessionStorage.removeItem(ACCOUNT_KEY);
  } catch {
    // Storage can be disabled.
  }
}

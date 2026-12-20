import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { untypedTable } from "@/lib/integrations/my-supabase/untyped";
import { isOrderId } from "@/lib/order-status";

const TIMEOUT_MS = 1200;
const checkoutAnalytics = () => untypedTable(supabaseAdmin, "order_checkout_analytics");

function projectToken(): string | undefined {
  // The test deployment shares the production database.
  if (!process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_live_")) return;
  return process.env.VITE_PUBLIC_POSTHOG_KEY;
}

/** Save only the ID the browser is already using with PostHog. */
export async function rememberCheckoutAnalytics(orderId: string, distinctId: string | null) {
  if (!projectToken() || !distinctId || !isOrderId(distinctId)) return;
  try {
    const { error } = await checkoutAnalytics()
      .insert({ order_id: orderId, distinct_id: distinctId })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) console.warn("Could not save checkout analytics context", error.code);
  } catch {
    console.warn("Could not save checkout analytics context");
  }
}

/** The order's guarded payment and delivery transitions call this once. */
export async function trackCheckoutOutcome(
  event: "payment_confirmed" | "order_delivered",
  order: { id: string; store_id: string | null },
) {
  const token = projectToken();
  if (!token || !order.store_id) return;
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const { data, error } = await checkoutAnalytics()
      .select("distinct_id")
      .eq("order_id", order.id)
      .abortSignal(signal)
      .maybeSingle();
    if (error) {
      console.warn("Could not read checkout analytics context", error.code);
      return;
    }
    const context = data as { distinct_id: string } | null;
    if (!context) return;

    const region = process.env.VITE_PUBLIC_POSTHOG_REGION === "eu" ? "eu" : "us";
    const response = await fetch("https://" + region + ".i.posthog.com/i/v0/e/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: token,
        event,
        distinct_id: context.distinct_id,
        properties: {
          $process_person_profile: false,
          // The server's location is unrelated to the buyer.
          $geoip_disable: true,
          order_id: order.id,
          store_id: order.store_id,
        },
      }),
      signal,
    });
    if (!response.ok) console.warn("Could not send checkout analytics event", response.status);
  } catch {
    console.warn("Could not send checkout analytics event");
  }
}

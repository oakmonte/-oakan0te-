import { createFileRoute } from "@tanstack/react-router";
import { paystackConfigured } from "@/lib/paystack.server";

// Whether checkout can actually finish, asked once as checkout opens. Buying
// is open before the payment and courier
// keys are in, and a buyer shouldn't learn that only after typing a whole
// address. Two booleans, no account detail: public on purpose.
export const Route = createFileRoute("/api/checkout/status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (new URL(request.url).searchParams.get("android_return") === "1")
          return new Response("Return to Oakmonte and tap Check payment.", {
            headers: { "Cache-Control": "no-store" },
          });
        return Response.json(
          {
            payments: paystackConfigured(),
            delivery: Boolean(process.env.SHIPBUBBLE_API_KEY),
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
      OPTIONS: async () => {
        const { androidCheckoutOptions } = await import("@/lib/android-checkout.server");
        return androidCheckoutOptions();
      },
      POST: async ({ request }) => {
        const { androidCheckout } = await import("@/lib/android-checkout.server");
        return androidCheckout(request);
      },
    },
  },
});

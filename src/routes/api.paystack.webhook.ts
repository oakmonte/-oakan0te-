import { createFileRoute } from "@tanstack/react-router";
import { verifyPaystackSignature } from "@/lib/paystack.server";
import { settlePaystackPayment } from "@/lib/orders.server";
import { settleTransfer } from "@/lib/payouts.server";
import { handleBankDispute, handleRefundEvent } from "@/lib/paystack-events.server";

// Paystack calls this when a charge succeeds, when a seller payout transfer
// lands or fails, when a refund lands or fails, and when a buyer's bank
// disputes a payment. The body is only trusted after
// its HMAC-SHA512 signature checks out against our secret key; an unsigned or
// forged call gets a 401 and changes nothing.
export const Route = createFileRoute("/api/paystack/webhook")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const secret = process.env.PAYSTACK_SECRET_KEY ?? "";
        const raw = await request.text();
        if (!verifyPaystackSignature(raw, request.headers.get("x-paystack-signature"), secret)) {
          return new Response("Invalid signature", { status: 401 });
        }

        let event: { event?: string; data?: Record<string, unknown> };
        try {
          event = JSON.parse(raw);
        } catch {
          return new Response("Bad payload", { status: 400 });
        }

        if (event.event === "charge.success" && event.data) {
          const result = await settlePaystackPayment({
            reference: String(event.data.reference ?? ""),
            amountKobo: Number(event.data.amount),
            currency: String(event.data.currency ?? ""),
            requestedKobo:
              event.data.requested_amount == null ? null : Number(event.data.requested_amount),
            domain: event.data.domain == null ? null : String(event.data.domain),
          });
          console.log("paystack charge.success", event.data.reference, result);
        }
        if (
          (event.event === "transfer.success" ||
            event.event === "transfer.failed" ||
            event.event === "transfer.reversed") &&
          event.data
        ) {
          await settleTransfer(event.event, String(event.data.reference ?? ""));
        }
        if (event.event && event.data) {
          await handleRefundEvent(event.event, event.data);
          await handleBankDispute(event.event, event.data);
        }
        // 200 for a valid signature so Paystack stops retrying; an unknown
        // reference is logged above, not an error to retry forever. Only a
        // database write that failed throws, and that one should be retried.
        return new Response("ok", { status: 200 });
      },
    },
  },
});

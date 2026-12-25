import { createFileRoute } from "@tanstack/react-router";
import {
  logStaffAction,
  readJson,
  requireStaff,
  staffError,
  staffJson,
  UUID_RE,
} from "@/lib/staff.server";
import { settleOwedRefund } from "@/lib/refunds.server";

// A buyer's refund that didn't go by itself: { action: "retry" } asks Paystack
// again, { action: "sent" } records that someone returned the money by hand.
// settleOwedRefund works out afresh whether anything is still owed. Admin only;
// every attempt is in the audit trail, refused ones included.
export const Route = createFileRoute("/api/staff/refunds/$paymentId")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { paymentId: string } }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        if (auth.staff.role !== "admin") return staffError("Only an admin can move money.", 403);
        if (!UUID_RE.test(params.paymentId)) return staffError("Not found", 404);

        const body = await readJson(request);
        const action = body?.action;
        if (action !== "retry" && action !== "sent") {
          return staffError("Say retry or sent.", 400);
        }
        const note = typeof body?.note === "string" ? body.note.trim().slice(0, 500) : "";
        const log = (detail: Record<string, unknown>) =>
          logStaffAction(auth.staff, `refund_${action}`, {
            detail: { payment_id: params.paymentId, ...detail, ...(note ? { note } : {}) },
          });

        try {
          const result = await settleOwedRefund(params.paymentId, action);
          await log(
            result.ok ? { ok: true, order_id: result.orderId } : { ok: false, error: result.error },
          );
          if (!result.ok) return staffError(result.error, result.status);
          return staffJson(result);
        } catch (err) {
          console.error("staff refund failed", action, params.paymentId, err);
          await log({ ok: false, error: "threw" });
          return staffError("Something went wrong. Refresh before trying again.", 500);
        }
      },
    },
  },
});

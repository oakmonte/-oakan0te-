import { createFileRoute } from "@tanstack/react-router";
import {
  logStaffAction,
  readJson,
  requireStaff,
  staffError,
  staffJson,
  UUID_RE,
} from "@/lib/staff.server";
import { staffExtendUnsent, staffRefundUnsent } from "@/lib/unsent-orders.server";

// A paid order the seller hasn't sent (unsent-orders.ts): { action: "refund" }
// declines it for the seller and returns the buyer's money; { action: "extend" }
// gives the seller more time. The refund is compare-and-set on the order
// (declineOrder), so a double tap or two staff at once refund once. Admin only,
// and every attempt is in the audit trail, refused ones included.
export const Route = createFileRoute("/api/staff/unsent/$orderId")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { orderId: string } }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        if (auth.staff.role !== "admin") return staffError("Only an admin can do this.", 403);
        if (!UUID_RE.test(params.orderId)) return staffError("Not found", 404);

        const body = await readJson(request);
        const action = body?.action;
        if (action !== "refund" && action !== "extend") {
          return staffError("Say refund or extend.", 400);
        }
        const note = typeof body?.note === "string" ? body.note.trim().slice(0, 500) : "";

        try {
          if (action === "refund") {
            const result = await staffRefundUnsent(params.orderId);
            await logStaffAction(auth.staff, "unsent_refund", {
              detail: {
                order_id: params.orderId,
                ok: result.ok,
                ...(result.ok
                  ? { refund: result.refund.outcome, refund_note: result.refund.note ?? null }
                  : { error: result.error }),
                ...(note ? { note } : {}),
              },
            });
            if (!result.ok) return staffError(result.error, result.status);
            return staffJson(result);
          }
          const result = await staffExtendUnsent(params.orderId, note);
          await logStaffAction(auth.staff, "unsent_extend", {
            detail: {
              order_id: params.orderId,
              ok: result.ok,
              ...(result.ok ? {} : { error: result.error }),
              ...(note ? { note } : {}),
            },
          });
          if (!result.ok) return staffError(result.error, result.status);
          return staffJson(result);
        } catch (err) {
          console.error("staff unsent action failed", action, params.orderId, err);
          await logStaffAction(auth.staff, `unsent_${action}`, {
            detail: { order_id: params.orderId, ok: false, error: "threw" },
          });
          return staffError("Something went wrong. Refresh before trying again.", 500);
        }
      },
    },
  },
});

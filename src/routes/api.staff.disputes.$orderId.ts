import { createFileRoute } from "@tanstack/react-router";
import {
  logStaffAction,
  readJson,
  requireStaff,
  staffError,
  staffJson,
  UUID_RE,
} from "@/lib/staff.server";
import { refundDispute, releaseDispute } from "@/lib/disputes.server";

// Settles one buyer's problem report: { action: "release" } pays the seller,
// { action: "refund" } cancels the order and returns the buyer's money. Both
// are compare-and-set on the order (disputes.server.ts), so a double tap or
// two staff at once move the money once. Admin only, and every attempt is in
// the audit trail, refused ones included.
export const Route = createFileRoute("/api/staff/disputes/$orderId")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { orderId: string } }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        if (auth.staff.role !== "admin") return staffError("Only an admin can move money.", 403);
        if (!UUID_RE.test(params.orderId)) return staffError("Not found", 404);

        const body = await readJson(request);
        const action = body?.action;
        if (action !== "release" && action !== "refund") {
          return staffError("Say release or refund.", 400);
        }
        const note = typeof body?.note === "string" ? body.note.trim().slice(0, 500) : "";

        try {
          const result =
            action === "release"
              ? await releaseDispute(params.orderId)
              : await refundDispute(params.orderId);
          await logStaffAction(auth.staff, `dispute_${action}`, {
            detail: {
              order_id: params.orderId,
              ok: result.ok,
              ...(result.ok
                ? "refund" in result
                  ? { refund: result.refund.outcome, refund_note: result.refund.note ?? null }
                  : { payout: result.payout }
                : { error: result.error }),
              ...(note ? { note } : {}),
            },
          });
          if (!result.ok) return staffError(result.error, result.status);
          return staffJson(result);
        } catch (err) {
          console.error("staff dispute action failed", action, params.orderId, err);
          await logStaffAction(auth.staff, `dispute_${action}`, {
            detail: { order_id: params.orderId, ok: false, error: "threw" },
          });
          return staffError("Something went wrong. Refresh before trying again.", 500);
        }
      },
    },
  },
});

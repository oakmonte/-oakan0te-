import { createFileRoute } from "@tanstack/react-router";
import {
  logStaffAction,
  readJson,
  requireStaff,
  staffError,
  staffJson,
  UUID_RE,
} from "@/lib/staff.server";
import { closeDispute, refundDispute, releaseDispute } from "@/lib/disputes.server";
import type { RefundOutcome } from "@/lib/refunds.server";
import { payUnpaidDelivery } from "@/lib/delivery-release.server";

type Result =
  | { ok: true; refund?: RefundOutcome; payout?: unknown }
  | { ok: false; status: number; error: string };

const ACTIONS: Record<string, (orderId: string) => Promise<Result>> = {
  /** Pays the seller. */
  release: releaseDispute,
  /** Cancels the order and returns the buyer's money. */
  refund: refundDispute,
  /** Puts away a report with no money left to move. */
  close: closeDispute,
  /** Tries again on a delivered order whose payout got lost. */
  pay: payUnpaidDelivery,
};

// Settles one order: a problem report, one nobody confirmed, or one delivered
// but never paid. Every money move is compare-and-set on the order
// (disputes.server.ts), so a double tap or two staff at once move it once. Admin only, and every attempt is in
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
        if (typeof action !== "string" || !Object.hasOwn(ACTIONS, action)) {
          return staffError("Say release, refund, close or pay.", 400);
        }
        const note = typeof body?.note === "string" ? body.note.trim().slice(0, 500) : "";

        try {
          const result = await ACTIONS[action](params.orderId);
          await logStaffAction(auth.staff, `dispute_${action}`, {
            detail: {
              order_id: params.orderId,
              ok: result.ok,
              ...(result.ok
                ? result.refund
                  ? { refund: result.refund.outcome, refund_note: result.refund.note ?? null }
                  : { payout: result.payout ?? null }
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

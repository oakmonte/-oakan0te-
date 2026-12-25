import { createFileRoute } from "@tanstack/react-router";
import { requireStaff, staffError, staffJson } from "@/lib/staff.server";
import {
  loadOpenDisputes,
  loadOwedPayouts,
  loadUnconfirmed,
  loadUnpaid,
} from "@/lib/disputes.server";
import { loadOwedRefunds } from "@/lib/refunds.server";
import { loadStuckOrders } from "@/lib/unsent-orders.server";

// The "Disputes & payouts" desk, everything where money is waiting on a person:
//   disputes     problem reports from buyers, and from their banks
//   unconfirmed  sent over a week ago, and nobody can say it arrived
//   refunds      buyers whose money hasn't gone back yet
//   unpaid       delivered, and the seller's payout never got written down
//   payouts      seller payouts still owed (a transfer that failed, never
//                started, or is waiting out a changed bank account)
//   stuck        paid orders the seller hasn't sent
// Read by any staff; the actions are admin-only (api.staff.disputes.$orderId,
// api.staff.refunds.$paymentId, api.staff.payouts.$ledgerId.retry).
export const Route = createFileRoute("/api/staff/disputes")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        try {
          const [disputes, unconfirmed, refunds, unpaid, payouts, stuck] = await Promise.all([
            loadOpenDisputes(),
            loadUnconfirmed(),
            loadOwedRefunds(),
            loadUnpaid(),
            loadOwedPayouts(),
            loadStuckOrders(),
          ]);
          return staffJson({
            disputes,
            unconfirmed,
            refunds,
            unpaid,
            payouts,
            stuck,
            canAct: auth.staff.role === "admin",
          });
        } catch (err) {
          console.error("staff disputes: load failed", err);
          return staffError("Couldn't load disputes. Try again.", 500);
        }
      },
    },
  },
});

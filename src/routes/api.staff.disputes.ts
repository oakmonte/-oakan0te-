import { createFileRoute } from "@tanstack/react-router";
import { requireStaff, staffError, staffJson } from "@/lib/staff.server";
import { loadOpenDisputes, loadOwedPayouts } from "@/lib/disputes.server";

// The "Disputes & payouts" desk: buyers' problem reports still waiting on
// Oakmonte, and seller payouts still owed (a transfer that failed or never
// started). Read by any staff; the actions are admin-only
// (api.staff.disputes.$orderId, api.staff.payouts.$ledgerId.retry).
export const Route = createFileRoute("/api/staff/disputes")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        try {
          const [disputes, payouts] = await Promise.all([loadOpenDisputes(), loadOwedPayouts()]);
          return staffJson({ disputes, payouts, canAct: auth.staff.role === "admin" });
        } catch (err) {
          console.error("staff disputes: load failed", err);
          return staffError("Couldn't load disputes. Try again.", 500);
        }
      },
    },
  },
});

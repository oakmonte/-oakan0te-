import { createFileRoute } from "@tanstack/react-router";
import {
  logStaffAction,
  readJson,
  requireStaff,
  staffError,
  staffJson,
  UUID_RE,
} from "@/lib/staff.server";
import { retryOwedPayout } from "@/lib/payouts.server";

// Retries a seller payout that is still owed. retryOwedPayout asks Paystack
// about every earlier attempt before sending a new one, so it never pays
// twice. Admin only; every attempt is in the audit trail.
export const Route = createFileRoute("/api/staff/payouts/$ledgerId/retry")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { ledgerId: string } }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        if (auth.staff.role !== "admin") return staffError("Only an admin can move money.", 403);
        if (!UUID_RE.test(params.ledgerId)) return staffError("Not found", 404);

        const body = await readJson(request);
        const staffNote = typeof body?.note === "string" ? body.note.trim().slice(0, 500) : "";

        try {
          const result = await retryOwedPayout(params.ledgerId);
          await logStaffAction(auth.staff, "payout_retry", {
            detail: {
              ledger_id: params.ledgerId,
              ok: result.ok,
              ...(result.ok
                ? { outcome: result.outcome, result_note: result.note }
                : { error: result.error }),
              ...(staffNote ? { note: staffNote } : {}),
            },
          });
          if (!result.ok) return staffError(result.error, result.status);
          return staffJson(result);
        } catch (err) {
          console.error("staff payout retry failed", params.ledgerId, err);
          await logStaffAction(auth.staff, "payout_retry", {
            detail: { ledger_id: params.ledgerId, ok: false, error: "threw" },
          });
          return staffError("Something went wrong. Refresh before trying again.", 500);
        }
      },
    },
  },
});

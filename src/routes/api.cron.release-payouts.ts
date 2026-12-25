import { createFileRoute } from "@tanstack/react-router";
import { payDueDeliveries, releaseOverdueOrders } from "@/lib/delivery-release.server";
import { sendHeldPayouts } from "@/lib/payouts.server";
import { remindUnfinishedStores } from "@/lib/setup-reminders.server";
import { nudgeUnsentSellers } from "@/lib/unsent-orders.server";

// Daily (vercel.json "crons"): releases orders the courier collected
// AUTO_RELEASE_DAYS ago with no delivery confirmation (autoReleaseDue), so a
// missed delivery webhook never holds a seller's money, and asks buyers on day
// 5 whether theirs came. Also pays courier deliveries whose 48-hour window for
// the buyer to report a problem has passed quietly, and any payout an earlier
// failure lost (payDueDeliveries); sends payouts that waited out a changed
// bank account (sendHeldPayouts); and reminds sellers of paid orders they haven't sent
// (nudgeUnsentSellers, day 2 and day 4), and sellers who stopped halfway
// through setup (remindUnfinishedStores, day 1 and day 4). Vercel calls it with "Authorization: Bearer $CRON_SECRET";
// without CRON_SECRET set in the project, it refuses everyone.
export const Route = createFileRoute("/api/cron/release-payouts")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const secret = process.env.CRON_SECRET;
        if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { released, asked } = await releaseOverdueOrders();
        const held = await payDueDeliveries();
        const waited = await sendHeldPayouts().catch((err) => {
          console.error("release-payouts: bank-change payouts failed", err);
          return 0;
        });
        // Reminders never hold up the money above.
        const nudged = await nudgeUnsentSellers().catch((err) => {
          console.error("release-payouts: unsent reminders failed", err);
          return 0;
        });
        const setup = await remindUnfinishedStores().catch((err) => {
          console.error("release-payouts: setup reminders failed", err);
          return 0;
        });
        const done = { released, asked, held, waited, nudged, setup };
        console.log("release-payouts", JSON.stringify(done));
        return Response.json(done);
      },
    },
  },
});

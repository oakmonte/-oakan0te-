import { createFileRoute } from "@tanstack/react-router";
import { releaseHeldPayouts, releaseOverdueOrders } from "@/lib/delivery-release.server";
import { nudgeUnsentSellers } from "@/lib/unsent-orders.server";

// Daily (vercel.json "crons"): releases orders that have been on the way
// AUTO_RELEASE_DAYS with no delivery confirmation (collected by the courier,
// or sent by a self-delivering seller; autoReleaseDue), so a missed delivery
// webhook never holds a seller's money. Also pays courier deliveries whose
// 48-hour window for the buyer to report a problem has passed quietly
// (releaseHeldPayouts), and reminds sellers of paid orders they haven't sent
// (nudgeUnsentSellers, day 2 and day 4). Vercel calls it with "Authorization: Bearer $CRON_SECRET";
// without CRON_SECRET set in the project, it refuses everyone.
export const Route = createFileRoute("/api/cron/release-payouts")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const secret = process.env.CRON_SECRET;
        if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
          return new Response("Unauthorized", { status: 401 });
        }
        const released = await releaseOverdueOrders();
        const held = await releaseHeldPayouts();
        // Reminders never hold up the money above.
        const nudged = await nudgeUnsentSellers().catch((err) => {
          console.error("release-payouts: unsent reminders failed", err);
          return 0;
        });
        console.log("release-payouts: released", released, "held paid", held, "nudged", nudged);
        return Response.json({ released, held, nudged });
      },
    },
  },
});

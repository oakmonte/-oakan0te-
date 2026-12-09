import { createFileRoute } from "@tanstack/react-router";
import { readOrderNumber } from "@/lib/delivery-code";
import { riderKeyForOrderNumber } from "@/lib/delivery-code.server";

// oakmonte.store/rider without a link: the rider types the order number and
// gets that order's rider page (/rider/<key>). The order number is printed on
// receipts and in the seller's messages, so knowing it already reaches the
// courier and the seller. The rider page it opens shows only the store and
// what's in the parcel, and still needs the seller's PIN and the buyer's code,
// with their own try limits. An order without a delivery code is a 404.
const NO_STORE = { "Cache-Control": "no-store, private" } as const;

export const Route = createFileRoute("/api/rider-lookup")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const body = (await request.json().catch(() => null)) as { order?: unknown } | null;
        const orderNumber = readOrderNumber(body?.order);
        const key = orderNumber ? await riderKeyForOrderNumber(orderNumber) : null;
        return key
          ? Response.json({ key }, { headers: NO_STORE })
          : Response.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
      },
    },
  },
});

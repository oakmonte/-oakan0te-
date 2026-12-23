import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { getRequestUser } from "@/lib/server-auth";
import { listOffers } from "@/lib/offers.server";

// The seller's Offers tab: every offer on their pieces, newest first. All their
// stores, since it sits in Messages, which is one inbox per person; each offer
// says which store it's for. The stores come from the session, never the request.
const NO_STORE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

export const Route = createFileRoute("/api/store/offers")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const user = await getRequestUser(request);
        if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
        try {
          const { data: stores, error } = await supabaseAdmin
            .from("stores")
            .select("id")
            .eq("owner_id", user.id);
          if (error) throw error;
          // No store yet is a normal state, not an error.
          const offers = stores.length
            ? await listOffers({ storeIds: stores.map((s) => s.id) })
            : [];
          return Response.json({ offers }, { headers: NO_STORE });
        } catch (err) {
          console.error("store offers list failed", err);
          return Response.json({ error: "Couldn't load offers." }, { status: 500 });
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { requireStaff, staffError, staffJson } from "@/lib/staff.server";
import { summarise, type FlagRow, type OrderRow, type SignalsResponse } from "@/lib/staff-signals";

// GET /api/staff/signals?days=28 -- off-platform signals per store: how often
// a store's chats tried to move a sale off Oakmonte (message_flags), and how
// many of those chats still ended in an Oakmonte order. Counts only; no
// message text is read or returned. Any staff role.

const MAX_FLAGS = 5000;
const CHUNK = 200;

// message_flags isn't in the generated types until its migration is applied.
const db = supabaseAdmin as unknown as SupabaseClient;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

export const Route = createFileRoute("/api/staff/signals")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;

        const asked = Number(new URL(request.url).searchParams.get("days"));
        const days = Number.isFinite(asked) && asked >= 1 && asked <= 365 ? Math.round(asked) : 28;
        const since = new Date(Date.now() - days * 86_400_000).toISOString();

        const { data: flagData, error } = await db
          .from("message_flags")
          .select("conversation_id, store_id, sender_id, sender_role, kind, blocked, created_at")
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(MAX_FLAGS);
        if (error) {
          // 42P01: the migration hasn't been applied yet.
          if (error.code === "42P01") {
            return staffJson({ days, since, total: 0, stores: [], notReady: true });
          }
          console.error("staff signals: load failed", error);
          return staffError("Could not load signals", 500);
        }
        const flags = (flagData ?? []) as FlagRow[];

        const storeIds = [...new Set(flags.map((f) => f.store_id).filter((s): s is string => !!s))];
        const conversationIds = [...new Set(flags.map((f) => f.conversation_id))];

        const stores = new Map<string, { name: string; username: string | null; owner: string }>();
        for (const ids of chunks(storeIds)) {
          const { data } = await supabaseAdmin
            .from("stores")
            .select("id, brand_name, store_username, owner_id")
            .in("id", ids);
          for (const s of data ?? []) {
            stores.set(s.id, {
              name: s.brand_name || s.store_username || "Unnamed store",
              username: s.store_username,
              owner: s.owner_id,
            });
          }
        }

        // The buyer in each flagged chat: the member who doesn't own its store.
        const storeOfChat = new Map(flags.map((f) => [f.conversation_id, f.store_id]));
        const buyerOf = new Map<string, string>();
        for (const ids of chunks(conversationIds)) {
          const { data } = await supabaseAdmin
            .from("conversation_members")
            .select("conversation_id, user_id")
            .in("conversation_id", ids);
          for (const m of data ?? []) {
            const storeId = storeOfChat.get(m.conversation_id);
            const owner = storeId ? stores.get(storeId)?.owner : undefined;
            if (owner && m.user_id !== owner) buyerOf.set(m.conversation_id, m.user_id);
          }
        }

        const orders: OrderRow[] = [];
        for (const ids of chunks(storeIds)) {
          const { data } = await supabaseAdmin
            .from("orders")
            .select("store_id, buyer_id, created_at")
            .in("store_id", ids)
            .gte("created_at", since);
          orders.push(...((data ?? []) as OrderRow[]));
        }

        const body: SignalsResponse = {
          days,
          since,
          total: flags.length,
          stores: summarise(flags, buyerOf, orders, stores),
        };
        return staffJson(body);
      },
    },
  },
});

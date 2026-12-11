import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import type { ContactKind } from "./contact-filter";
import type { NudgeKind } from "./off-platform";

// Writes message_flags rows: counts of chats that tried to move a sale off
// Oakmonte (see the migration 20261211130000_message_flags.sql). Service role,
// server only. Never stores message text.
//
// Best effort by design: a flag is a statistic, so nothing here may fail,
// slow or block the message itself. Every error is logged and swallowed --
// including "relation does not exist" before the migration is applied.

export type FlagKind = NudgeKind | `blocked_${ContactKind}`;

type Role = "seller" | "buyer" | "unknown";

// message_flags isn't in the generated types until its migration is applied
// and types.ts regenerated; until then it is written through an untyped view
// of the same client. Swap for `supabaseAdmin` once the types have it.
const db = supabaseAdmin as unknown as SupabaseClient;

/** Which side of a chat the sender is on, and the store involved: the store
 *  owned by the seller in the conversation. Exported for tests. */
export function sideOf(
  senderId: string,
  otherId: string,
  stores: { id: string; owner_id: string }[],
): { role: Role; storeId: string | null } {
  const senderStore = stores.find((s) => s.owner_id === senderId) ?? null;
  const otherStore = stores.find((s) => s.owner_id === otherId) ?? null;
  // Two sellers talking: the store being bought from is the other's, and
  // which side the sender is on can't be told from ownership alone.
  if (senderStore && otherStore) return { role: "unknown", storeId: otherStore.id };
  if (senderStore) return { role: "seller", storeId: senderStore.id };
  if (otherStore) return { role: "buyer", storeId: otherStore.id };
  return { role: "unknown", storeId: null };
}

async function conversationOf(messageId: string): Promise<string | null> {
  const { data } = await db
    .from("messages")
    .select("conversation_id")
    .eq("id", messageId)
    .maybeSingle();
  return (data as { conversation_id: string } | null)?.conversation_id ?? null;
}

/** Records one flag. Only for a chat between two people: notes to self have
 *  no other member and are skipped. */
export async function recordFlag(input: {
  conversationId?: string | null;
  messageId?: string | null;
  senderId: string;
  kind: FlagKind;
  blocked: boolean;
}): Promise<void> {
  try {
    const conversationId =
      input.conversationId ?? (input.messageId ? await conversationOf(input.messageId) : null);
    if (!conversationId) return;

    const { data: members } = await db
      .from("conversation_members")
      .select("user_id")
      .eq("conversation_id", conversationId);
    const otherId = (members as { user_id: string }[] | null)?.find(
      (m) => m.user_id !== input.senderId,
    )?.user_id;
    if (!otherId) return;

    const { data: stores } = await db
      .from("stores")
      .select("id, owner_id")
      .in("owner_id", [input.senderId, otherId]);
    const { role, storeId } = sideOf(
      input.senderId,
      otherId,
      (stores as { id: string; owner_id: string }[] | null) ?? [],
    );

    const { error } = await db.from("message_flags").insert({
      conversation_id: conversationId,
      message_id: input.blocked ? null : (input.messageId ?? null),
      sender_id: input.senderId,
      store_id: storeId,
      sender_role: role,
      kind: input.kind,
      blocked: input.blocked,
    });
    if (error) console.error("message flag not recorded:", error.message);
  } catch (err) {
    console.error("message flag not recorded:", err);
  }
}

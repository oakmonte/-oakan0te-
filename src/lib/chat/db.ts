/**
 * The browser client chat runs on, and the row shapes chat code passes around.
 *
 * Rows come from the generated `types.ts`, with the text columns that a check
 * constraint limits narrowed to those values. InboxRow stays written out: a
 * function's result columns come out of the generator all non-null, and
 * list_inbox returns nulls for a chat with no messages or no other member.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/integrations/my-supabase/client";
import type { Database, Json, Tables } from "@/lib/integrations/my-supabase/types";

export type ConversationKind = "direct" | "self";
export type MessageKind = "text" | "image" | "audio";

export type MessageRow = Omit<Tables<"messages">, "kind"> & { kind: MessageKind };
export type MemberRow = Tables<"conversation_members">;
export type ReactionRow = Tables<"message_reactions">;

/** What the other member of a chat may see of you. Private to its owner since
 *  20260929120000_read_receipts_setting; these two tables carry the rest.
 *  Both are written by the database only. read_at stops advancing while the
 *  reader has receipts off, and the row is invisible to a viewer whose own
 *  receipts are off. */
export type ReadReceiptRow = Tables<"conversation_read_receipts">;
export type PresenceRow = Tables<"conversation_presence">;

export type MessagingSettingsRow = Tables<"messaging_settings">;

/** media_path: a photo in chat-media under support/<user id>/, when there is one. */
export type SupportMessageRow = Omit<Tables<"support_messages">, "sender"> & {
  sender: "user" | "support";
};

export type InboxRow = {
  conversation_id: string;
  kind: ConversationKind;
  last_message_at: string;
  pinned_at: string | null;
  muted: boolean;
  archived_at: string | null;
  marked_unread: boolean;
  last_read_at: string;
  cleared_at: string | null;
  other_user_id: string | null;
  other_username: string | null;
  other_display_name: string | null;
  other_avatar_url: string | null;
  other_last_read_at: string | null;
  other_last_delivered_at: string | null;
  other_last_active_at: string | null;
  blocked_by_me: boolean;
  last_message_id: string | null;
  last_message_sender_id: string | null;
  last_message_kind: MessageKind | null;
  last_message_body: string | null;
  last_message_meta: Json | null;
  last_message_deleted: boolean;
  last_message_created_at: string | null;
  unread_count: number;
};

/** The client chat runs on. Normally the app's own session; a storefront
 *  swaps in its buyer identity while it's on screen (buyer-session.ts), so a
 *  seller previewing their own website chats as an anonymous buyer without
 *  being signed out of their store. Only one chat surface is ever mounted at
 *  a time, which is what makes a single switch safe. */
let activeClient: SupabaseClient = supabase as unknown as SupabaseClient;

export function setChatClient(client: SupabaseClient | null) {
  activeClient = client ?? (supabase as unknown as SupabaseClient);
}

export function getChatClient(): SupabaseClient {
  return activeClient;
}

export const chatDb = new Proxy({} as SupabaseClient<Database>, {
  get(_, prop) {
    const value = Reflect.get(activeClient, prop, activeClient);
    return typeof value === "function" ? value.bind(activeClient) : value;
  },
});

export const CHAT_MEDIA_BUCKET = "chat-media";

/** PostgREST's answer when a table or function is not in its schema cache --
 *  i.e. the messaging migration has not been applied to this database yet. */
export function isMissingSchema(error: { code?: string } | null | undefined): boolean {
  return (
    !!error &&
    (error.code === "PGRST202" ||
      error.code === "PGRST205" ||
      error.code === "42P01" ||
      error.code === "42883")
  );
}

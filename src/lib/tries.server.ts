import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";

// Wrong-attempt counting for anything guessable, on the same atomic counter
// the rider page uses (rider_note_try / rider_forget_try, migration
// 20261209120000): one try is noted before checking, and forgotten when the
// guess was right, so only wrong ones count. Per key, per rolling hour.

const rpc = () => supabaseAdmin as unknown as SupabaseClient;

/** Notes a try for `key`. Null when `key` is already at `cap` this hour. */
export async function noteTry(key: string, cap: number): Promise<{ id: number } | null> {
  const { data, error } = await rpc().rpc("rider_note_try", { p_who: key, p_cap: cap });
  if (error) throw new Error(error.message);
  const row = (data as { try_id: number }[] | null)?.[0];
  return row ? { id: row.try_id } : null;
}

export async function forgetTry(id: number): Promise<void> {
  const { error } = await rpc().rpc("rider_forget_try", { p_id: id });
  if (error) console.error("try not forgotten", error.message);
}

export async function hashKey(prefix: string, value: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${prefix}:${value}`),
  );
  return `${prefix}:${Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

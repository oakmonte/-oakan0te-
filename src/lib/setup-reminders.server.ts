import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { tellOwner } from "@/lib/notices.server";
import { withTimeout } from "@/lib/push.server";
import { REMIND_DAYS, setupReminder, setupReminderDue } from "@/lib/setup-reminders";

const DAY = 24 * 60 * 60 * 1000;

/** The daily run (api.cron.release-payouts): reminds the owners of unfinished
 *  stores. Returns how many. An owner with two unfinished stores hears about
 *  the newer one only. */
export async function remindUnfinishedStores(now = new Date()): Promise<number> {
  const oldest = new Date(now.getTime() - (Math.max(...REMIND_DAYS) + 1) * DAY).toISOString();
  const { data: stores, error } = await supabaseAdmin
    .from("stores")
    .select("id, owner_id, brand_name, theme_id, created_at")
    .is("onboarded_at", null)
    // Hidden by Oakmonte: there's nothing for them to finish.
    .is("moderation_report_id", null)
    .gte("created_at", oldest)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(`unfinished stores: ${error.message}`);

  const told = new Set<string>();
  let sent = 0;
  for (const s of stores ?? []) {
    const day = s.created_at ? setupReminderDue(s.created_at, now) : null;
    if (day === null || !s.owner_id || told.has(s.owner_id)) continue;
    const { count, error: countErr } = await supabaseAdmin
      .from("products")
      .select("id", { count: "exact", head: true })
      .eq("store_id", s.id);
    // Unknown isn't "none": don't tell someone with products they have none.
    if (countErr) {
      console.error("setup reminder skipped", s.id, countErr.message);
      continue;
    }
    told.add(s.owner_id);
    const { button, ...words } = setupReminder(
      {
        name: s.brand_name?.trim() || "your store",
        hasProduct: (count ?? 0) > 0,
        hasTheme: !!s.theme_id,
      },
      day,
    );
    await withTimeout(
      tellOwner(s.owner_id, words, { key: `setup-${day}-${s.id}`, path: "/store", button }),
      4000,
    );
    sent++;
  }
  return sent;
}

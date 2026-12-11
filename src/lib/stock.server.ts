import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";

// Moving a variant's stock_qty without losing updates. There is no increment
// RPC, so each change is compare-and-set on the value just read, retried if
// another payment or decline moved it in between -- two buyers paying for one
// variant at once both count, instead of one silently overwriting the other.
// Variants without stock tracking (stock_qty null) are left alone.

const TRIES = 5;

export type StockChange =
  | { tracked: false }
  /** short: units the change wanted but weren't there (an oversell). */
  | { tracked: true; short: number }
  | { tracked: true; failed: true };

export async function changeStock(variantId: string, delta: number): Promise<StockChange> {
  for (let i = 0; i < TRIES; i++) {
    const { data: v, error } = await supabaseAdmin
      .from("product_variants")
      .select("stock_qty")
      .eq("id", variantId)
      .maybeSingle();
    if (error) break;
    if (!v || v.stock_qty == null) return { tracked: false };
    const want = v.stock_qty + delta;
    const next = Math.max(0, want);
    const { data: moved, error: writeErr } = await supabaseAdmin
      .from("product_variants")
      .update({ stock_qty: next })
      .eq("id", variantId)
      .eq("stock_qty", v.stock_qty)
      .select("id");
    if (writeErr) break;
    if (moved?.length) return { tracked: true, short: want < 0 ? -want : 0 };
  }
  console.error("stock change not saved", variantId, delta);
  return { tracked: true, failed: true };
}

import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { getRequestUser } from "@/lib/server-auth";
import { deleteMedia, deletePersonalFiles, mediaConfig } from "@/lib/account-files.server";

// profiles.id cascades to stores/creators/curators/follows/posts (verified via
// information_schema against the live project — no migration file defines
// these, they predate migration tracking). Everything under a store ALSO
// cascades from stores.id except products, import_jobs, tags and
// store_locations, which are NO ACTION — deleting a store that still has any
// of those left in it fails with a foreign key violation instead of silently
// cascading.
//
// store_locations was missed when this was written, so deleting the account of
// any seller who had added a location failed outright with a 500 (found
// 2026-09-16 deleting a real account). The list above is now the full result
// of the information_schema query, not a remembered subset — re-run it if a
// new child table lands under stores. product_tags is
// NO ACTION on both sides, so it has to go before either products or tags.
// Deleting products first (which cascades product_variants, product_options,
// product_collections, product_size_measurements, post_product_tags) then
// clears the one thing tags' own NO ACTION constraint was guarding against.
//
// Files aren't covered by foreign keys: account-files.server.ts deletes them,
// before any row goes. If that fails, the account is still there to try again
// with; the other way round, nothing would be left to say whose files they were.
export const Route = createFileRoute("/api/account/delete")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const user = await getRequestUser(request);
        if (!user) {
          return Response.json({ error: "Not signed in" }, { status: 401 });
        }

        const { data: stores, error: storesError } = await supabaseAdmin
          .from("stores")
          .select("id")
          .eq("owner_id", user.id);
        if (storesError) {
          console.error("account delete: failed to list stores", storesError);
          return Response.json({ error: "Could not delete account" }, { status: 500 });
        }
        const storeIds = (stores ?? []).map((s) => s.id);

        if (storeIds.length > 0) {
          // Orders and payout records outlive the account (migration
          // 20261204120000: their store link is cleared, not the rows). But a
          // seller can't walk away from a paid order a buyer is waiting for, or
          // from money still owed to them -- finish those first.
          const [{ count: openOrders, error: openError }, { count: owed, error: owedError }] =
            await Promise.all([
              supabaseAdmin
                .from("orders")
                .select("id", { count: "exact", head: true })
                .in("store_id", storeIds)
                .in("status", ["paid", "shipped"]),
              supabaseAdmin
                .from("payout_ledger")
                .select("id", { count: "exact", head: true })
                .in("store_id", storeIds)
                .eq("kind", "seller")
                .eq("status", "owed"),
            ]);
          // A delivered order has one payout row. Fewer rows than orders means a
          // payout is still held, or was lost and is waiting to be retried.
          const [
            { count: delivered, error: deliveredError },
            { count: payouts, error: payoutsError },
          ] = await Promise.all([
            supabaseAdmin
              .from("orders")
              .select("id", { count: "exact", head: true })
              .in("store_id", storeIds)
              .eq("status", "delivered"),
            supabaseAdmin
              .from("payout_ledger")
              .select("id", { count: "exact", head: true })
              .in("store_id", storeIds)
              .eq("kind", "seller"),
          ]);
          const checkError = openError ?? owedError ?? deliveredError ?? payoutsError;
          if (checkError) {
            console.error("account delete: failed to check orders", checkError);
            return Response.json({ error: "Could not delete account" }, { status: 500 });
          }
          if (openOrders) {
            return Response.json(
              {
                error:
                  "You have orders that are paid but not delivered yet. Deliver or refund them, then delete your account.",
              },
              { status: 409 },
            );
          }
          if (owed || (delivered ?? 0) > (payouts ?? 0)) {
            return Response.json(
              {
                error:
                  "Oakmonte still owes you a payout. Once it has been paid out you can delete your account.",
              },
              { status: 409 },
            );
          }
          // Nobody has paid for these, so nobody is waiting on them.
          const { error: cancelError } = await supabaseAdmin
            .from("orders")
            .update({ status: "cancelled", updated_at: new Date().toISOString() })
            .in("store_id", storeIds)
            .in("status", ["awaiting_acceptance", "awaiting_payment"]);
          if (cancelError) {
            console.error("account delete: failed to cancel unpaid orders", cancelError);
            return Response.json({ error: "Could not delete account" }, { status: 500 });
          }
        }

        const media = mediaConfig();
        try {
          if (media) {
            await deleteMedia(media, user.id, storeIds);
          } else {
            // The test site shares the live database but can't reach the live
            // files. Someone who never sold or posted has none there.
            const { count, error } = await supabaseAdmin
              .from("posts")
              .select("id", { count: "exact", head: true })
              .eq("user_id", user.id);
            if (error) throw error;
            if (count || storeIds.length > 0) {
              return Response.json(
                {
                  error: "This account has photos or videos. Delete it on oakmonte.store instead.",
                },
                { status: 409 },
              );
            }
          }
          await deletePersonalFiles(supabaseAdmin, user.id);
        } catch (err) {
          console.error("account delete: failed to delete files", err);
          return Response.json(
            { error: "We couldn't delete all your photos and videos. Please try again." },
            { status: 502 },
          );
        }

        if (storeIds.length > 0) {
          const { data: products, error: productsError } = await supabaseAdmin
            .from("products")
            .select("id")
            .in("store_id", storeIds);
          if (productsError) {
            console.error("account delete: failed to list products", productsError);
            return Response.json({ error: "Could not delete account" }, { status: 500 });
          }
          const productIds = (products ?? []).map((p) => p.id);

          const { data: tags, error: tagsError } = await supabaseAdmin
            .from("tags")
            .select("id")
            .in("store_id", storeIds);
          if (tagsError) {
            console.error("account delete: failed to list tags", tagsError);
            return Response.json({ error: "Could not delete account" }, { status: 500 });
          }
          const tagIds = (tags ?? []).map((t) => t.id);

          if (productIds.length > 0 || tagIds.length > 0) {
            const { error: productTagsError } = await supabaseAdmin
              .from("product_tags")
              .delete()
              .or(
                [
                  productIds.length > 0 ? `product_id.in.(${productIds.join(",")})` : null,
                  tagIds.length > 0 ? `tag_id.in.(${tagIds.join(",")})` : null,
                ]
                  .filter(Boolean)
                  .join(","),
              );
            if (productTagsError) {
              console.error("account delete: failed to clear product_tags", productTagsError);
              return Response.json({ error: "Could not delete account" }, { status: 500 });
            }
          }

          const { error: locationsError } = await supabaseAdmin
            .from("store_locations")
            .delete()
            .in("store_id", storeIds);
          if (locationsError) {
            console.error("account delete: failed to clear store_locations", locationsError);
            return Response.json({ error: "Could not delete account" }, { status: 500 });
          }

          const { error: importJobsError } = await supabaseAdmin
            .from("import_jobs")
            .delete()
            .in("store_id", storeIds);
          if (importJobsError) {
            console.error("account delete: failed to clear import_jobs", importJobsError);
            return Response.json({ error: "Could not delete account" }, { status: 500 });
          }

          const { error: productsDeleteError } = await supabaseAdmin
            .from("products")
            .delete()
            .in("store_id", storeIds);
          if (productsDeleteError) {
            console.error("account delete: failed to delete products", productsDeleteError);
            return Response.json({ error: "Could not delete account" }, { status: 500 });
          }

          const { error: tagsDeleteError } = await supabaseAdmin
            .from("tags")
            .delete()
            .in("store_id", storeIds);
          if (tagsDeleteError) {
            console.error("account delete: failed to delete tags", tagsDeleteError);
            return Response.json({ error: "Could not delete account" }, { status: 500 });
          }
        }

        // Cascades stores, creators, curators, follows, posts.
        const { error: profileError } = await supabaseAdmin
          .from("profiles")
          .delete()
          .eq("id", user.id);
        if (profileError) {
          console.error("account delete: failed to delete profile", profileError);
          return Response.json({ error: "Could not delete account" }, { status: 500 });
        }

        // Last — revokes the login itself. If this throws, the account's data
        // is already gone but the auth user survives, which is the safer
        // failure mode (support can still find the account to finish the job)
        // than the reverse order leaving unreachable auth-only ghost data.
        const { error: authError } = await supabaseAdmin.auth.admin.deleteUser(user.id);
        if (authError) {
          console.error("account delete: failed to delete auth user", authError);
          return Response.json({ error: "Could not delete account" }, { status: 500 });
        }

        return Response.json({ ok: true });
      },
    },
  },
});

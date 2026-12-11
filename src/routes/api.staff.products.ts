import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { computeIsComplete } from "@/lib/product-completeness";
import {
  logStaffAction,
  readJson,
  requireStaff,
  staffError,
  staffJson,
  UUID_RE,
} from "@/lib/staff.server";

// Staff adding products to a client's store, so a client can go from nothing
// to a live store in one sitting. Simple products only (one price, one stock
// number, up to five photos); variants and sizes are still done in the
// client's dashboard via "Open as client".
//
// Writes the same rows as the seller form (product-save.ts), in the same
// order: the product lands as an incomplete draft and is promoted only once
// its variant and stock rows exist, so a half-written product is never live.
//
// GET  ?store_id=  -> the store's products (newest first) and its theme
// POST {store_id, title, description?, price, stock, weight_grams, images[]}
// PUT  {store_id, theme_id|null}  -> sets the store's theme
// Every write is in staff_actions.

function slug(title: string) {
  return (
    title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 60) +
    "-" +
    Math.random().toString(36).slice(2, 7)
  );
}

async function storeExists(id: string) {
  const { data } = await supabaseAdmin.from("stores").select("id").eq("id", id).maybeSingle();
  return !!data;
}

export const Route = createFileRoute("/api/staff/products")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        const storeId = new URL(request.url).searchParams.get("store_id") ?? "";
        if (!UUID_RE.test(storeId)) return staffError("Not found", 404);

        const { data: store } = await supabaseAdmin
          .from("stores")
          .select("id, brand_name, store_username, theme_id")
          .eq("id", storeId)
          .maybeSingle();
        if (!store) return staffError("Not found", 404);

        const { data: products } = await supabaseAdmin
          .from("products")
          .select(
            "id, title, status, is_complete, created_at, product_variants(price, stock_qty, main_image_url)",
          )
          .eq("store_id", storeId)
          .order("created_at", { ascending: false })
          .limit(100);

        return staffJson({
          store,
          products: (products ?? []).map((p) => {
            const v = p.product_variants?.[0];
            return {
              id: p.id,
              title: p.title,
              status: p.status,
              is_complete: p.is_complete,
              price: v?.price ?? null,
              stock: v?.stock_qty ?? null,
              image: v?.main_image_url ?? null,
            };
          }),
        });
      },

      POST: async ({ request }: { request: Request }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        const body = await readJson(request);
        const storeId = typeof body?.store_id === "string" ? body.store_id : "";
        if (!UUID_RE.test(storeId) || !(await storeExists(storeId))) {
          return staffError("Not found", 404);
        }

        const title = typeof body?.title === "string" ? body.title.trim().slice(0, 150) : "";
        const description =
          typeof body?.description === "string" ? body.description.trim().slice(0, 4000) : "";
        const price = Number(body?.price);
        const stock = Number(body?.stock);
        const weight = Number(body?.weight_grams);
        if (!title) return staffError("Give the product a name", 400);
        if (!Number.isFinite(price) || price <= 0 || price > 100_000_000) {
          return staffError("Enter the price in naira", 400);
        }
        if (!Number.isInteger(stock) || stock < 0 || stock > 100_000) {
          return staffError("Stock must be a whole number", 400);
        }
        if (!Number.isFinite(weight) || weight <= 0 || weight > 100_000) {
          return staffError("Enter the weight in grams", 400);
        }

        // Photos must be ones our own upload route made for this store.
        const prefix = process.env.BUNNY_PULL_ZONE_HOSTNAME
          ? `https://${process.env.BUNNY_PULL_ZONE_HOSTNAME}/products/${storeId}/`
          : null;
        const images = Array.isArray(body?.images)
          ? body.images.filter((u): u is string => typeof u === "string").slice(0, 5)
          : [];
        if (!prefix || images.some((u) => !u.startsWith(prefix))) {
          return staffError("Upload the photos again", 400);
        }

        const { data: product, error: productErr } = await supabaseAdmin
          .from("products")
          .insert({
            store_id: storeId,
            handle: slug(title),
            title,
            description_short: description || null,
            status: "draft",
            source_platform: "staff",
            is_complete: false,
          })
          .select("id")
          .single();
        if (productErr || !product) {
          console.error("staff products: insert failed", productErr);
          return staffError("Could not add the product", 500);
        }

        const cleanup = async () => {
          await supabaseAdmin.from("products").delete().eq("id", product.id);
        };

        const { data: variant, error: variantErr } = await supabaseAdmin
          .from("product_variants")
          .insert({
            product_id: product.id,
            price,
            stock_qty: stock,
            weight_grams: weight,
            main_image_url: images[0] ?? null,
            additional_image_urls: images.length > 1 ? images.slice(1) : null,
          })
          .select("id")
          .single();
        if (variantErr || !variant) {
          console.error("staff products: variant insert failed", variantErr);
          await cleanup();
          return staffError("Could not add the product", 500);
        }

        const { error: stockErr } = await supabaseAdmin
          .from("product_variant_stock")
          .insert({ variant_id: variant.id, location_id: null, quantity: stock });
        if (stockErr) {
          console.error("staff products: stock insert failed", stockErr);
          await cleanup();
          return staffError("Could not add the product", 500);
        }

        const complete = computeIsComplete({
          title,
          variants: [{ price, mainImageUrl: images[0] ?? null, weightGrams: weight }],
        });
        const { error: finalErr } = await supabaseAdmin
          .from("products")
          .update({ status: "active", is_complete: complete })
          .eq("id", product.id);
        if (finalErr) {
          console.error("staff products: publish failed", finalErr);
          await cleanup();
          return staffError("Could not add the product", 500);
        }

        await logStaffAction(auth.staff, "add_product_for_client", {
          storeId,
          detail: { product_id: product.id, title },
        });
        return staffJson({ id: product.id, is_complete: complete }, { status: 201 });
      },

      PUT: async ({ request }: { request: Request }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        const body = await readJson(request);
        const storeId = typeof body?.store_id === "string" ? body.store_id : "";
        const themeId = body?.theme_id;
        if (!UUID_RE.test(storeId) || !(await storeExists(storeId))) {
          return staffError("Not found", 404);
        }
        if (themeId !== null && (typeof themeId !== "string" || !UUID_RE.test(themeId))) {
          return staffError("Unknown theme", 400);
        }
        if (themeId) {
          const { data: theme } = await supabaseAdmin
            .from("store_themes")
            .select("id")
            .eq("id", themeId)
            .eq("is_active", true)
            .maybeSingle();
          if (!theme) return staffError("Unknown theme", 400);
        }
        const { error } = await supabaseAdmin
          .from("stores")
          .update({ theme_id: themeId })
          .eq("id", storeId);
        if (error) return staffError("Could not set the theme", 500);
        await logStaffAction(auth.staff, "set_store_theme", { storeId, detail: { themeId } });
        return staffJson({ ok: true });
      },
    },
  },
});

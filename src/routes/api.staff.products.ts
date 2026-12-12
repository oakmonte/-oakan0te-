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
            const vs = p.product_variants ?? [];
            const prices = vs.map((x) => x.price).filter((x): x is number => x != null);
            return {
              id: p.id,
              title: p.title,
              status: p.status,
              is_complete: p.is_complete,
              // Cheapest variant, total stock across all of them.
              price: prices.length ? Math.min(...prices) : null,
              stock: vs.reduce((n, x) => n + (x.stock_qty ?? 0), 0),
              variants: vs.length,
              image: vs.find((x) => x.main_image_url)?.main_image_url ?? null,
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

        // Variants (optional): up to 3 options like Size / Colour, and one row
        // per combination with its own price and stock. No options means one
        // plain variant, as before.
        const parsed = parseVariants(body?.options, body?.variants, price, stock);
        if ("error" in parsed) return staffError(parsed.error, 400);
        const { options, rows } = parsed;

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

        // Ids minted here so options, values, variants and links can be
        // cross-linked in one pass (canonical-product-schema: write order
        // products -> options -> values -> variants -> links, both the flat
        // option1_* columns and the join table).
        const optionIds = options.map(() => crypto.randomUUID());
        const valueIds = new Map<string, string>();
        const optionsPayload = options.map((o, i) => ({
          id: optionIds[i],
          product_id: product.id,
          name: o.name,
          position: i,
        }));
        const valuesPayload = options.flatMap((o, oi) =>
          o.values.map((v, vi) => {
            const id = crypto.randomUUID();
            valueIds.set(`${oi}|${v}`, id);
            return { id, option_id: optionIds[oi], value: v, position: vi };
          }),
        );
        const variantsPayload = rows.map((r) => ({
          id: crypto.randomUUID(),
          product_id: product.id,
          option1_name: options[0]?.name ?? null,
          option1_value: r.values[0] ?? null,
          option2_name: options[1]?.name ?? null,
          option2_value: r.values[1] ?? null,
          option3_name: options[2]?.name ?? null,
          option3_value: r.values[2] ?? null,
          price: r.price,
          stock_qty: r.stock,
          weight_grams: weight,
          main_image_url: images[0] ?? null,
          additional_image_urls: images.length > 1 ? images.slice(1) : null,
        }));
        const linksPayload = rows.flatMap((r, ri) =>
          r.values.map((v, oi) => ({
            variant_id: variantsPayload[ri].id,
            option_id: optionIds[oi],
            value_id: valueIds.get(`${oi}|${v}`)!,
          })),
        );
        const stockPayload = variantsPayload.map((v) => ({
          variant_id: v.id,
          location_id: null,
          quantity: v.stock_qty,
        }));

        const steps: [string, () => PromiseLike<{ error: unknown }>][] = [];
        if (optionsPayload.length > 0) {
          steps.push([
            "product_options",
            () => supabaseAdmin.from("product_options").insert(optionsPayload),
          ]);
          steps.push([
            "product_option_values",
            () => supabaseAdmin.from("product_option_values").insert(valuesPayload),
          ]);
        }
        steps.push([
          "product_variants",
          () => supabaseAdmin.from("product_variants").insert(variantsPayload),
        ]);
        if (linksPayload.length > 0) {
          steps.push([
            "product_variant_options",
            () => supabaseAdmin.from("product_variant_options").insert(linksPayload),
          ]);
        }
        steps.push([
          "product_variant_stock",
          () => supabaseAdmin.from("product_variant_stock").insert(stockPayload),
        ]);
        for (const [table, run] of steps) {
          const { error } = await run();
          if (error) {
            console.error(`staff products: ${table} insert failed`, error);
            await cleanup();
            return staffError("Could not add the product", 500);
          }
        }

        const complete = computeIsComplete({
          title,
          variants: rows.map((r) => ({
            price: r.price,
            mainImageUrl: images[0] ?? null,
            weightGrams: weight,
          })),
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
          detail: { product_id: product.id, title, variants: rows.length },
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

type ParsedVariants =
  | { error: string }
  | {
      options: { name: string; values: string[] }[];
      rows: { values: string[]; price: number; stock: number }[];
    };

/** Checks the form's options and per-combination rows. Every row must name
 *  one value from each option, once; a row's price defaults to the main
 *  price. With no options, a single plain row at the main price and stock. */
function parseVariants(
  rawOptions: unknown,
  rawRows: unknown,
  price: number,
  stock: number,
): ParsedVariants {
  const options = (Array.isArray(rawOptions) ? rawOptions : [])
    .map((o) => {
      const rec = (o ?? {}) as { name?: unknown; values?: unknown };
      const name = typeof rec.name === "string" ? rec.name.trim().slice(0, 40) : "";
      const values = Array.from(
        new Set(
          (Array.isArray(rec.values) ? rec.values : [])
            .filter((v): v is string => typeof v === "string")
            .map((v) => v.trim().slice(0, 40))
            .filter(Boolean),
        ),
      );
      return { name, values };
    })
    .filter((o) => o.name && o.values.length > 0);

  if (options.length === 0) return { options: [], rows: [{ values: [], price, stock }] };
  if (options.length > 3) return { error: "Use at most 3 options (e.g. Size, Colour, Material)" };
  if (new Set(options.map((o) => o.name.toLowerCase())).size !== options.length) {
    return { error: "Two options have the same name" };
  }

  const rows: { values: string[]; price: number; stock: number }[] = [];
  const seen = new Set<string>();
  for (const r of Array.isArray(rawRows) ? rawRows : []) {
    const rec = (r ?? {}) as { values?: unknown; price?: unknown; stock?: unknown };
    const values = Array.isArray(rec.values)
      ? rec.values.map((v) => (typeof v === "string" ? v.trim() : ""))
      : [];
    if (values.length !== options.length || values.some((v, i) => !options[i].values.includes(v))) {
      return { error: "A variant doesn't match the options. Rebuild the list and try again." };
    }
    const key = values.join("\u0000");
    if (seen.has(key)) continue;
    seen.add(key);
    const rowPrice = rec.price === "" || rec.price == null ? price : Number(rec.price);
    const rowStock = Number(rec.stock);
    if (!Number.isFinite(rowPrice) || rowPrice <= 0 || rowPrice > 100_000_000) {
      return { error: `Enter a price for ${values.join(" / ")}` };
    }
    if (!Number.isInteger(rowStock) || rowStock < 0 || rowStock > 100_000) {
      return { error: `Stock for ${values.join(" / ")} must be a whole number` };
    }
    rows.push({ values, price: rowPrice, stock: rowStock });
  }
  if (rows.length === 0) return { error: "Add at least one variant" };
  if (rows.length > 200) return { error: "That's more than 200 variants. Split the product." };
  return { options, rows };
}

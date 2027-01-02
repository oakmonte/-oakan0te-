import { createClient } from "@supabase/supabase-js";
import { expect, test } from "bun:test";
import type { Database } from "./integrations/my-supabase/types";
import { productIdFromSlug, productPageSlug, productPageUrl } from "./product-address";
import { loadPublicProduct } from "./public-product.server";
import { rewriteStoreHostIn, rewriteStoreHostOut, isStorePath } from "./store-host";

const product = { id: "3ee62624-ac5e-483f-9663-6edc4c41722c", title: "Àdìrẹ Wrap" };
const store = {
  id: "00000000-0000-4000-8000-000000000001",
  store_username: "jade",
  brand_name: "Jade",
  custom_domain: null,
};
const slug = productPageSlug(product);

test("readable product addresses keep the same lossless id after a rename", () => {
  expect(slug).toMatch(/^adire-wrap-/);
  expect(productIdFromSlug(slug)).toBe(product.id);
  expect(productIdFromSlug(productPageSlug({ ...product, title: "New title" }))).toBe(product.id);
  expect(productPageSlug({ ...product, id: product.id.replace(/c$/, "d") })).not.toBe(slug);
  expect(productIdFromSlug("not-a-product")).toBeNull();
  expect(productPageUrl("https://jade.oakmonte.store/", product)).toBe(
    "https://jade.oakmonte.store/products/" + slug,
  );
  expect(productPageUrl("https://oakmonte.store/shop/jade", product)).toBe(
    "https://oakmonte.store/shop/jade/products/" + slug,
  );
});

test("standalone product paths retain the current storefront through host rewrites", () => {
  const publicUrl = new URL("https://jade.oakmonte.store/products/" + slug);
  const internal = rewriteStoreHostIn(publicUrl);
  expect(isStorePath(publicUrl.pathname)).toBe(true);
  expect(internal?.pathname).toBe("/shop/jade/products/" + slug);
  expect(internal && rewriteStoreHostOut(internal)?.href).toBe(publicUrl.href);
  expect(rewriteStoreHostIn(new URL("https://oakmonte.store/products/" + slug))).toBeUndefined();
});

function catalogue({
  visible = true,
  active = true,
  inStock = true,
  broken = false,
}: { visible?: boolean; active?: boolean; inStock?: boolean; broken?: boolean } = {}) {
  return createClient<Database>("https://supabase.example", "anon", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        const table = url.pathname.split("/").at(-1);
        if (table === "stores") {
          expect(url.searchParams.get("select")).toBe("id,store_username,brand_name,custom_domain");
          expect(url.searchParams.get("personal_storefront_only")).toBe("eq.false");
          expect(url.searchParams.get("onboarded_at")).toBe("not.is.null");
          return Response.json(
            visible && url.searchParams.get("store_username") === "eq.jade" ? [store] : [],
          );
        }
        if (table === "products") {
          expect(url.searchParams.get("store_id")).toBe("eq." + store.id);
          expect(url.searchParams.get("status")).toBe("eq.active");
          if (broken) return Response.json({ message: "catalogue unavailable" }, { status: 500 });
          if (!active || url.searchParams.get("id") !== "eq." + product.id)
            return Response.json([]);
          return Response.json([
            {
              ...product,
              description_long: "<p>Hand-dyed cotton &amp; linen.</p>",
              product_variants: [
                {
                  price: 2000,
                  stock_qty: 0,
                  continue_selling_out_of_stock: false,
                  main_image_url: null,
                  additional_image_urls: [],
                },
                {
                  price: 2500,
                  stock_qty: inStock ? 3 : 0,
                  continue_selling_out_of_stock: false,
                  main_image_url: "https://images.example/wrap.jpg",
                  additional_image_urls: [],
                },
              ],
            },
          ]);
        }
        if (table === "drop_products" || table === "product_collections") return Response.json([]);
        throw new Error("Unexpected catalogue table " + table);
      },
    },
  });
}

test("public product data carries the current name, public photos and a buyable price", async () => {
  const staleSlug = productPageSlug({ ...product, title: "Previously named" });
  const data = await loadPublicProduct("jade", staleSlug, "jade.oakmonte.store", catalogue());
  expect(data).toMatchObject({
    slug,
    url: "https://jade.oakmonte.store/products/" + slug,
    description: "Hand-dyed cotton & linen.",
    photos: ["https://images.example/wrap.jpg"],
    price: 2500,
    inStock: true,
  });
  expect(
    await loadPublicProduct("jade", slug, "oakmonte.store", catalogue({ inStock: false })),
  ).toMatchObject({ price: 2000, inStock: false });
});

test("unknown, inactive, hidden and wrong-store products resolve as missing", async () => {
  expect(await loadPublicProduct("jade", "missing", "oakmonte.store", catalogue())).toBeNull();
  expect(
    await loadPublicProduct("jade", slug, "oakmonte.store", catalogue({ active: false })),
  ).toBeNull();
  expect(
    await loadPublicProduct("jade", slug, "oakmonte.store", catalogue({ visible: false })),
  ).toBeNull();
  expect(await loadPublicProduct("jade", slug, "other.oakmonte.store", catalogue())).toBeNull();
  expect(await loadPublicProduct("other", slug, "oakmonte.store", catalogue())).toBeNull();
  await expect(
    loadPublicProduct("jade", slug, "oakmonte.store", catalogue({ broken: true })),
  ).rejects.toMatchObject({ message: "catalogue unavailable" });
});

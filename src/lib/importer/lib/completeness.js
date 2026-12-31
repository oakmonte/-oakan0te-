// What `products.is_complete` means.
//
// MIRROR OF src/lib/product-completeness.ts IN THE OAKMONTE APP REPO.
// That copy and this one are the only mechanism carrying the rule across the
// repo boundary — change one and change the other, or an imported product and
// a hand-created one stop meaning the same thing by the same name.
//
// Two axes live on `products` and answer different questions:
//
//   status       seller intent      — draft vs active, governs buyer visibility
//   is_complete  record readiness   — whether it CAN be listed at all
//
// Neither may be inferred from the other. An import always writes
// status: 'draft' (publishing is a seller decision, never an importer's) and
// computes is_complete from what actually landed.
//
// The rule this replaced required title, both descriptions, brand,
// product_type, category_id, and per variant sku + barcode + material +
// material_feel + cost_price. The mapper also hardcoded categoryId to null, so
// the category check could never pass: is_complete was unconditionally false
// for every import ever run, and the rest of the rule was unreachable code.
// Barcode, cost price and material_feel are fields a seller may reasonably
// never fill; gating listability on them makes the flag a nag, not a signal.

/**
 * @param {{ title: string|null, variants: Array<{ price: number|null, mainImageUrl: string|null, weightGrams: number|null }> }} input
 * @returns {string[]} what's still missing, in the order a seller would fix it; empty means complete
 */
export function missingForCompleteness(input) {
  const missing = [];

  if (!input.title || !input.title.trim()) missing.push("a title");
  if (input.variants.length === 0) {
    missing.push("at least one variant");
    return missing;
  }

  // Counted rather than listed per-variant: "3 variants have no price" is
  // actionable, a list of every offending variant key is not.
  const unpriced = input.variants.filter((v) => v.price == null || v.price <= 0).length;
  const unpictured = input.variants.filter((v) => !v.mainImageUrl || !v.mainImageUrl.trim()).length;
  const unweighed = input.variants.filter(
    (v) => v.weightGrams == null || v.weightGrams <= 0,
  ).length;

  const label = (n) => (input.variants.length === 1 ? "" : ` (${n})`);
  if (unpriced > 0) missing.push(`a price${label(unpriced)}`);
  if (unpictured > 0) missing.push(`a photo${label(unpictured)}`);
  if (unweighed > 0) missing.push(`a weight${label(unweighed)}`);

  return missing;
}

export function computeIsComplete(input) {
  return missingForCompleteness(input).length === 0;
}

/**
 * Convenience for the plan shape both importers build: a product with
 * `title` and `variants[{ price, mainImageUrl, weightGrams }]` already uses
 * these exact field names, so this is just a narrowing.
 */
export function computeIsCompleteForPlanProduct(product) {
  return computeIsComplete({
    title: product.title,
    variants: (product.variants ?? []).map((v) => ({
      price: v.price,
      mainImageUrl: v.mainImageUrl,
      weightGrams: v.weightGrams,
    })),
  });
}

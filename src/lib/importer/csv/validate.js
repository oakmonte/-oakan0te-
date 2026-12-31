// The "validate" stage. Checks a plan against the import contract *before*
// anything is written, so a bad mapping is a rejected job rather than a
// corrupted catalogue.
//
// Errors abort the run. Warnings are recorded on the job and let it through —
// an import that lands a product with no price is normal (that is what
// is_complete is for), and rejecting it would be worse than importing it.
//
// With no test runner in either repo, this validator plus the plan artifact is
// the closest thing the import path has to a test.

import { computeIsComplete } from "./map.js";

const FLAT_OPTION_SLOTS = 3;

export function validatePlan(plan, { storeId }) {
  const errors = [];
  const warnings = [...(plan.warnings ?? [])];

  if (!storeId) errors.push({ scope: "job", message: "Job has no store_id" });

  if (plan.products.length === 0) {
    errors.push({
      scope: "file",
      message:
        "No products found. Check that the file has a product name or Handle column and at least one row.",
    });
  }

  const seenIdentity = new Set();
  const seenSkus = new Map();

  for (const product of plan.products) {
    const where = product.externalHandle ?? "(no handle)";

    // ---- identity -------------------------------------------------------
    if (!product.externalHandle) {
      errors.push({
        scope: "product",
        handle: where,
        message: "Product has no external handle to reconcile against",
      });
    }

    if (typeof product.externalHandle !== "string") {
      // A numeric external id would already have been rounded by JSON.parse or
      // Number() before reaching here. Catching it now is cheap; catching it
      // after a duplicate catalogue appears is not.
      errors.push({
        scope: "product",
        handle: where,
        message: `external_handle must be a string, got ${typeof product.externalHandle}`,
      });
    }

    const identity = `${storeId}::${product.sourcePlatform}::${product.externalHandle}`;
    if (seenIdentity.has(identity)) {
      errors.push({
        scope: "product",
        handle: where,
        message:
          "Two entries claim the same (store_id, source_platform, external_handle) — they would overwrite each other",
      });
    }
    seenIdentity.add(identity);

    // ---- status and completeness ---------------------------------------
    if (product.status !== "draft") {
      errors.push({
        scope: "product",
        handle: where,
        message: `Imported products must start as draft, got "${product.status}"`,
      });
    }

    const recomputed = computeIsComplete(product);
    if (recomputed !== product.isComplete) {
      errors.push({
        scope: "product",
        handle: where,
        message: "is_complete does not match the data — it must be computed, never assumed",
      });
    }

    // ---- options --------------------------------------------------------
    if (product.options.length > FLAT_OPTION_SLOTS) {
      // The contract allows either failing the job or recording the extras
      // normalized-only. Recording them is the less destructive choice: the
      // purchasable combinations survive in product_variant_options, and only
      // the legacy flat columns are short. Once the flat columns are dropped
      // this warning disappears on its own.
      const overflow = product.options.slice(FLAT_OPTION_SLOTS).map((o) => o.name);
      warnings.push({
        handle: where,
        warning: `${product.options.length} options, but only the first ${FLAT_OPTION_SLOTS} fit the flat option columns. ${overflow.join(", ")} will be stored normalized-only.`,
      });
    }

    const optionNames = new Set(product.options.map((o) => o.name.toLowerCase()));

    for (const option of product.options) {
      if (option.values.length === 0) {
        errors.push({
          scope: "product",
          handle: where,
          message: `Option "${option.name}" has no values`,
        });
      }
    }

    // ---- variants -------------------------------------------------------
    if (product.variants.length === 0) {
      warnings.push({
        handle: where,
        warning: "No variants — product imports with no price, stock or SKU",
      });
    }

    for (const [index, variant] of product.variants.entries()) {
      const variantWhere = variant.sku
        ? `${where} / ${variant.sku}`
        : `${where} / variant ${index + 1}`;

      for (const { optionName, value } of variant.optionValues) {
        if (!optionNames.has(optionName.toLowerCase())) {
          errors.push({
            scope: "variant",
            handle: where,
            message: `Variant references option "${optionName}" that is not on the product`,
          });
          continue;
        }
        const option = product.options.find(
          (o) => o.name.toLowerCase() === optionName.toLowerCase(),
        );
        if (!option.values.some((v) => v.value.toLowerCase() === value.toLowerCase())) {
          errors.push({
            scope: "variant",
            handle: where,
            message: `Variant references value "${value}" that is not in option "${optionName}"`,
          });
        }
      }

      // A product with option axes whose variant carries none of them is the
      // signature of a "Simple" base row sitting alongside real combinations.
      // It imports fine, but it is a variant a buyer cannot reach through the
      // option pickers, so the seller should know it is there.
      if (product.options.length > 0 && variant.optionValues.length === 0) {
        warnings.push({
          handle: where,
          warning: `${variantWhere} has no option values while the product has ${product.options.length} — it will not be selectable through the option pickers`,
        });
      }

      if (
        product.options.length > 0 &&
        variant.optionValues.length > 0 &&
        variant.optionValues.length < product.options.length
      ) {
        warnings.push({
          handle: where,
          warning: `${variantWhere} is missing values for ${product.options.length - variant.optionValues.length} of the product's options`,
        });
      }

      if (variant.price === null) {
        warnings.push({ handle: where, warning: `${variantWhere} has no price` });
      }
      if (variant.price !== null && variant.price < 0) {
        errors.push({
          scope: "variant",
          handle: where,
          message: `${variantWhere} has a negative price`,
        });
      }
      if (variant.stockQty !== null && variant.stockQty < 0) {
        warnings.push({
          handle: where,
          warning: `${variantWhere} has negative stock — importing as-is`,
        });
      }
      if (!variant.mainImageUrl) {
        warnings.push({ handle: where, warning: `${variantWhere} has no image` });
      }

      if (variant.sku) {
        const previous = seenSkus.get(variant.sku);
        if (previous && previous !== where) {
          warnings.push({
            handle: where,
            warning: `SKU ${variant.sku} also appears on "${previous}"`,
          });
        }
        seenSkus.set(variant.sku, where);
      }
    }

    // Two variants with an identical option combination are ambiguous: the
    // storefront picker cannot choose between them.
    const combos = new Set();
    for (const variant of product.variants) {
      const key = variant.optionValues
        .map(({ optionName, value }) => `${optionName.toLowerCase()}=${value.toLowerCase()}`)
        .sort()
        .join("|");
      if (key && combos.has(key)) {
        warnings.push({
          handle: where,
          warning: `Duplicate option combination (${key}) — only one of these variants will be reachable`,
        });
      }
      combos.add(key);
    }
  }

  return { errors, warnings, ok: errors.length === 0 };
}

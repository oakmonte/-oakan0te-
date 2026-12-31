// Rows -> canonical plan. Reads nothing from the database and writes nothing:
// this is the "plan" stage of plan -> validate -> execute, so its output can be
// inspected, diffed and stored before anything touches a seller catalogue.

import { toText } from "./fields.js";
import { computeIsCompleteForPlanProduct } from "../lib/completeness.js";

/**
 * `is_complete` means "has enough data to be listable": a title, and every
 * variant priced, pictured and weighed. The rule itself lives in
 * lib/completeness.js, mirrored from the app repo so an imported product and a
 * hand-created one mean the same thing by the same name.
 *
 * category_id is deliberately NOT part of it. It is always null out of a CSV —
 * there is no reliable way to resolve a free-text collection name onto the
 * category tree, and the contract is explicit that a wrong category is harder
 * to find later than a missing one. The previous rule required it anyway,
 * which made is_complete unconditionally false for every import ever run.
 *
 * status stays 'draft' regardless; the two fields answer different questions.
 */
export function computeIsComplete(product) {
  return computeIsCompleteForPlanProduct(product);
}

/**
 * Pulls the option slots off one row.
 *
 * Slots whose *name* matches a profile's optionSlotsAsVariantFields rule are
 * lifted out as variant columns instead of option axes — "Material: Cotton" is
 * a property of the garment, not something a buyer picks. Doing this before
 * counting options is what keeps a Size/Color/Material file inside the three
 * flat option columns.
 *
 * `carriedNames` carries an option slot's name forward across rows for the
 * same product. Shopify's own export (and its templates) print "Option1 Name"
 * only on a product's first row — every continuation/variant row underneath
 * repeats the value ("Small", "gray", ...) with the name column left blank.
 * Without carrying it forward, `name && value` never matches on those rows and
 * every variant past the first silently loses its option axis. Formats that
 * repeat the name on every row (Oakmonte's own template does) just keep
 * re-writing the same carried value, so this is safe either way.
 */
function readOptionSlots(get, row, profile, carriedNames) {
  const slots = [];
  for (let i = 1; i <= profile.optionSlotCount; i += 1) {
    const explicitName = toText(get(row, `option${i}Name`));
    if (explicitName) carriedNames[i] = explicitName;
    const name = explicitName ?? carriedNames[i] ?? null;
    const value = toText(get(row, `option${i}Value`));
    // Shopify's stand-in for "no options" — not something a buyer picks.
    if (name?.toLowerCase() === "title" && value?.toLowerCase() === "default title") continue;
    if (name && value) slots.push({ name, value });
  }

  const variantFields = {};
  const options = [];

  for (const slot of slots) {
    const rules = Object.entries(profile.optionSlotsAsVariantFields ?? {});
    const lifted = rules.find(
      ([field, pattern]) => pattern.test(slot.name.trim()) && variantFields[field] === undefined,
    );

    // The label is kept alongside the value because a lifted field may have to
    // be promoted back to a real option axis later (see promoteVaryingFields),
    // and it should reappear under the name the seller's file used.
    if (lifted) variantFields[lifted[0]] = { label: slot.name.trim(), value: slot.value };
    else options.push(slot);
  }

  return { options, variantFields };
}

/**
 * Lifting Material out of the option slots is right when every variant shares
 * one material — it is a property of the garment, not a choice, and it would
 * otherwise burn one of three flat option slots.
 *
 * It is wrong when the material *varies*: a Large/Black Cotton and a
 * Large/Black Wool then collapse to the same option combination, and only one
 * of them is reachable through the storefront pickers. In that case the field
 * is promoted back to an option axis. product_variants.material stays populated
 * either way — the column and the axis answer different questions, and the
 * canonical schema wants the column regardless.
 */
function promoteVaryingFields(variants) {
  const promoted = [];
  const fields = new Set(variants.flatMap((v) => Object.keys(v.liftedFields ?? {})));

  for (const field of fields) {
    const seen = new Map();
    for (const variant of variants) {
      const entry = variant.liftedFields?.[field];
      if (entry) seen.set(entry.value.toLowerCase(), entry.label);
    }

    // One distinct value (or none) — leave it as a plain variant column.
    if (seen.size <= 1) continue;

    const label = [...seen.values()][0];
    promoted.push(field);

    for (const variant of variants) {
      const entry = variant.liftedFields?.[field];
      if (entry) variant.optionValues.push({ optionName: label, value: entry.value });
    }
  }

  return promoted;
}

/**
 * A Bumpa file lists a product as one "Simple" row followed by a row per real
 * choice. When there are real choices, the Simple row isn't one of them: kept
 * as a variant it can't be picked, yet it is the first one a shopper sees, at
 * its own price. Its photos are passed on to the choices that have none.
 */
function dropBaseRows(product) {
  const choices = product.variants.filter((v) => v.optionValues.length > 0);
  if (choices.length === 0 || choices.length === product.variants.length) return;

  const extraImages = product.variants.find(
    (v) => v.optionValues.length === 0 && v.additionalImageUrls.length > 0,
  );
  for (const choice of choices) {
    if (choice.additionalImageUrls.length === 0 && extraImages) {
      choice.additionalImageUrls = extraImages.additionalImageUrls;
    }
  }
  product.warnings.push(
    "The row with no size, colour or other option was left out, because this product has options",
  );
  product.variants = choices;
}

function buildVariant(get, row, profile, product) {
  const coerce = profile.coerce;
  const { options, variantFields } = readOptionSlots(get, row, profile, product.optionNames);

  return {
    sku: coerce.sku(get(row, "sku")),
    barcode: coerce.barcode(get(row, "barcode")),
    price: coerce.price(get(row, "price")),
    compareAtPrice: coerce.compareAtPrice(get(row, "compareAtPrice")),
    costPrice: coerce.costPrice(get(row, "costPrice")),
    stockQty: coerce.stockQty(get(row, "stockQty")),
    weightGrams: coerce.weightGrams(get(row, "weightKg")),
    // Raw source text. Deliberately not fuzzy-matched onto the controlled
    // material vocabulary here — the seller confirms it, because a wrong
    // material silently misdescribes a garment.
    material: variantFields.material?.value ?? null,
    materialFeel: variantFields.materialFeel?.value ?? null,
    mainImageUrl: coerce.mainImage(get(row, "mainImage")) ?? product.parentMainImage ?? null,
    additionalImageUrls: coerce.additionalImages(get(row, "additionalImages")),
    optionValues: options.map((slot) => ({ optionName: slot.name, value: slot.value })),
    // Scratch state consumed by promoteVaryingFields, stripped before the plan
    // is written out.
    liftedFields: variantFields,
  };
}

/**
 * Collects the option axes for a product from its variants, preserving
 * first-seen order for both names and values. Order matters: option position is
 * a unique key in the schema, and shuffling it between re-imports would rewrite
 * every variant link for no reason.
 */
export function collectOptions(variants) {
  const byName = new Map();

  for (const variant of variants) {
    for (const { optionName, value } of variant.optionValues) {
      const key = optionName.toLowerCase();
      if (!byName.has(key)) byName.set(key, { name: optionName, values: [] });
      const option = byName.get(key);
      if (!option.values.some((v) => v.toLowerCase() === value.toLowerCase()))
        option.values.push(value);
    }
  }

  return Array.from(byName.values()).map((option, index) => ({
    name: option.name,
    position: index,
    values: option.values.map((value, valueIndex) => ({ value, position: valueIndex })),
  }));
}

/**
 * @returns {{ products: Array, warnings: Array, skippedRows: Array }}
 */
export function mapRowsToPlan(rows, get, profile, { storeId, sourcePlatform }) {
  // The job's own platform wins over the profile's default. A Bumpa CSV is
  // detected as the `oakmonte` profile (the two exports are the same shape),
  // whose sourcePlatform is 'csv' — so without this every Bumpa upload landed
  // stamped 'csv'. That is not cosmetic: source_platform is part of the
  // reconciliation key, so an API pull later using 'bumpa' would fail to match
  // these rows and duplicate the seller's entire catalogue.
  const platform = sourcePlatform ?? profile.sourcePlatform;
  const byHandle = new Map();
  const warnings = [];
  const skippedRows = [];
  const derivedHandleWarned = { explicit: false };

  let lastHandle = null;

  rows.forEach((row, index) => {
    const rowNumber = index + 2; // +1 for zero-index, +1 for the header line

    // Three grouping shapes turn up in real exports, in this order of
    // preference:
    //
    //  1. an explicit handle/slug column — the only stable one, because it
    //     survives a seller renaming a product;
    //  2. no handle column at all, one row per product, grouped by title;
    //  3. no handle column, and variant rows that leave title blank and
    //     continue the product above (the Shopify CSV shape).
    //
    // Falling back is worth it because rejecting shape 2 or 3 outright sends
    // the seller back to spreadsheet surgery, but the fallbacks are recorded as
    // warnings: a title-derived identity re-imports as a *new* product if the
    // seller edits the title, which an explicit handle would not.
    const rawHandle = get(row, "handle");
    const rawTitle = get(row, "title");

    let source = rawHandle;
    if (!source && rawTitle) {
      source = rawTitle;
      if (!derivedHandleWarned.explicit) {
        derivedHandleWarned.explicit = true;
        warnings.push({
          handle: null,
          warning:
            "No handle column found — product identity was derived from the title. Re-importing after a title change will create a new product rather than updating the existing one.",
        });
      }
    }
    if (!source && lastHandle) {
      source = lastHandle; // continuation row for the product above
    }

    if (!source) {
      skippedRows.push({
        row: rowNumber,
        reason: "No handle, title, or preceding product to attach to",
      });
      return;
    }

    const externalHandle = profile.coerce.externalHandle(source);
    lastHandle = source;

    let product = byHandle.get(externalHandle);
    if (!product) {
      product = {
        storeId,
        externalHandle,
        // Required by the database. A name with no Latin letters or digits
        // slugs to nothing, hence the last fallback.
        handle: profile.coerce.handle(source) || "product",
        sourcePlatform: platform,
        title: null,
        descriptionLong: null,
        descriptionShort: null,
        brand: null,
        productType: null,
        categoryId: null,
        collections: [],
        status: "draft", // never 'active' — publishing is a seller decision
        variants: [],
        parentMainImage: null,
        gallery: [], // scratch: photos listed one per row, see profiles/shopify.js
        optionNames: {}, // scratch: carries option slot names across rows, see readOptionSlots
        sourceRows: [],
        warnings: [],
      };
      byHandle.set(externalHandle, product);
    }

    product.sourceRows.push(rowNumber);

    const galleryImage = get(row, "galleryImage");
    if (galleryImage && !product.gallery.includes(galleryImage)) product.gallery.push(galleryImage);

    if (profile.isParentRow(get, row)) {
      product.title = profile.coerce.title(get(row, "title")) ?? product.title;
      product.descriptionLong =
        profile.coerce.descriptionLong(get(row, "descriptionLong")) ?? product.descriptionLong;
      product.descriptionShort =
        profile.coerce.descriptionShort(get(row, "descriptionShort")) ?? product.descriptionShort;
      product.brand = profile.coerce.brand(get(row, "brand")) ?? product.brand;
      product.productType = profile.coerce.productType(get(row, "rowType")) ?? product.productType;

      const collections = profile.coerce.collections(get(row, "collections"));
      if (collections.length) product.collections = collections;

      product.parentMainImage =
        galleryImage ?? profile.coerce.mainImage(get(row, "mainImage")) ?? product.parentMainImage;
    }

    if (profile.isVariantRow(get, row)) {
      product.variants.push(buildVariant(get, row, profile, product));
    }
  });

  const products = [];

  for (const product of byHandle.values()) {
    // Must run before collectOptions so a promoted field becomes a real axis.
    const promoted = promoteVaryingFields(product.variants);
    for (const field of promoted) {
      product.warnings.push(
        `"${field}" varies between variants, so it was kept as a selectable option as well as a variant field`,
      );
    }
    for (const variant of product.variants) delete variant.liftedFields;

    dropBaseRows(product);
    product.options = collectOptions(product.variants);

    // Backfill images that only existed on the parent row.
    for (const variant of product.variants) {
      if (!variant.mainImageUrl)
        variant.mainImageUrl = product.parentMainImage ?? product.gallery[0] ?? null;
      if (variant.additionalImageUrls.length === 0) {
        variant.additionalImageUrls = product.gallery.filter((url) => url !== variant.mainImageUrl);
      }
    }

    if (product.variants.length === 0) {
      product.warnings.push(
        "No purchasable variant rows — product will import with no price or stock",
      );
    }
    if (!product.title) {
      product.warnings.push("No title found on any row for this handle");
    }

    delete product.parentMainImage;
    delete product.gallery;
    delete product.optionNames;
    product.isComplete = computeIsComplete(product);
    products.push(product);
  }

  for (const product of products) {
    for (const warning of product.warnings) {
      warnings.push({ handle: product.externalHandle, warning });
    }
  }

  return { products, warnings, skippedRows };
}

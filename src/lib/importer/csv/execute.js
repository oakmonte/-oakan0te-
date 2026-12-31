// The "execute" stage. Walks a validated plan and commits it one product at a
// time.
//
// There are no transactions here — this is PostgREST, not a stored procedure —
// so the write order is forced by foreign keys and every failure mode has to be
// handled explicitly:
//
//   products -> product_options -> product_option_values
//            -> product_variants -> product_variant_options
//
// UUIDs are minted client-side so the whole graph can be cross-linked in one
// pass without round-tripping for generated ids or trusting insert order to
// come back intact. That is the pattern the manual listing form already uses.

import { randomUUID } from "node:crypto";
import { supabase } from "../lib/supabase.js";
import { log } from "../lib/logger.js";
import { computeIsCompleteForPlanProduct } from "../lib/completeness.js";
import { createMediaCache, rehostProductImages } from "./media.js";

const FLAT_OPTION_SLOTS = 3;

/**
 * Reconciliation key is (store_id, source_platform, external_handle) — never
 * `handle`, which is Oakmonte's own slug and can collide between two genuinely
 * different source products.
 *
 * Done as a select rather than an upsert with onConflict so the importer does
 * not depend on a unique index existing. The worker processes one job at a time
 * and claims it atomically, so there is no concurrent writer to race with.
 */
async function findExistingProduct(product) {
  const { data, error } = await supabase
    .from("products")
    .select("id, title")
    .eq("store_id", product.storeId)
    .eq("source_platform", product.sourcePlatform)
    .eq("external_handle", product.externalHandle)
    .maybeSingle();

  if (error) throw new Error(`Lookup failed: ${error.message}`);
  return data ?? null;
}

function productRow(product) {
  return {
    store_id: product.storeId,
    handle: product.handle,
    title: product.title,
    description_long: product.descriptionLong,
    description_short: product.descriptionShort,
    brand: product.brand,
    product_type: product.productType,
    category_id: product.categoryId,
    status: product.status,
    source_platform: product.sourcePlatform,
    external_handle: product.externalHandle,
    is_complete: product.isComplete,
  };
}

/**
 * What a re-import may change on a product that is already here: only what the
 * file actually says. Never its status (it may be on sale), its category (no
 * file carries one, the seller picked it) or its handle, and an empty cell
 * never wipes something the seller has since filled in.
 */
function productPatch(product, isComplete) {
  const { store_id, handle, status, category_id, source_platform, external_handle, ...rest } =
    productRow(product);
  return { ...withoutEmpty(rest), is_complete: isComplete };
}

const isEmpty = (value) =>
  value === null || value === undefined || (Array.isArray(value) && value.length === 0);

function withoutEmpty(row) {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => !isEmpty(value)));
}

/**
 * Builds the flat option1_*..option3_* columns for one variant.
 *
 * These are written *alongside* product_variant_options, never instead of it.
 * The dual representation is a live expand/contract window: filling only the
 * flat columns produces variants invisible to normalized queries, and filling
 * only the join table produces variants invisible to everything still reading
 * the flat columns. Both, every time.
 *
 * Beyond three options the flat columns simply run out; the normalized side
 * carries the rest, which the validator has already warned about.
 */
function flatOptionColumns(variant, options) {
  const columns = {};

  options.slice(0, FLAT_OPTION_SLOTS).forEach((option, index) => {
    const slot = index + 1;
    const match = variant.optionValues.find(
      (ov) => ov.optionName.toLowerCase() === option.name.toLowerCase(),
    );
    columns[`option${slot}_name`] = match ? option.name : null;
    columns[`option${slot}_value`] = match ? match.value : null;
  });

  for (let slot = options.length + 1; slot <= FLAT_OPTION_SLOTS; slot += 1) {
    columns[`option${slot}_name`] = null;
    columns[`option${slot}_value`] = null;
  }

  return columns;
}

async function insertRows(table, rows) {
  if (rows.length === 0) return;
  const { error } = await supabase.from(table).insert(rows);
  if (error) throw new Error(`${table}: ${error.message}`);
}

const FLAT_OPTION_COLUMNS = [1, 2, 3].flatMap((slot) => [
  `option${slot}_name`,
  `option${slot}_value`,
]);

/** "colour=red|size=m", or '' for a variant with no options. */
function comboOf(row) {
  return [1, 2, 3]
    .filter((slot) => row[`option${slot}_name`] && row[`option${slot}_value`])
    .map((slot) =>
      `${row[`option${slot}_name`]}=${row[`option${slot}_value`]}`.trim().toLowerCase(),
    )
    .sort()
    .join("|");
}

/**
 * Which existing variant each incoming one is: the same choice of options, or
 * failing that the same SKU. Variant ids must survive a re-import — buyers'
 * offers and per-location stock are deleted with the variant, and carts point
 * at it (see src/lib/product-variant-ids.ts in the app, the same rule for the
 * product form).
 *
 * @returns {Map<string, object>} incoming variant id -> existing row
 */
function matchVariants(incoming, existing) {
  const free = new Set(existing);
  const matches = new Map();

  const claim = (same) => {
    for (const row of incoming) {
      if (matches.has(row.id)) continue;
      const hit = [...free].find((candidate) => same(row, candidate));
      if (!hit) continue;
      matches.set(row.id, hit);
      free.delete(hit);
    }
  };

  claim((a, b) => comboOf(a) === comboOf(b) && a.sku === b.sku);
  claim((a, b) => comboOf(a) !== "" && comboOf(a) === comboOf(b));
  claim((a, b) => a.sku && a.sku === b.sku);
  // One variant before and one now, with nothing to choose: the same thing.
  if (incoming.length === 1 && existing.length === 1)
    claim((a, b) => comboOf(a) === "" && comboOf(b) === "");

  return matches;
}

/**
 * Builds every child row for one product without touching the database.
 *
 * Kept pure and exported so the exact payload can be inspected in a dry run —
 * neither repo has a test runner, so being able to print what *would* be
 * written is the only way to check the dual option representation before it
 * reaches a seller's catalogue.
 */
export function buildChildRows(productId, product) {
  const optionRows = [];
  const valueRows = [];
  const valueIdByOptionValue = new Map();

  for (const option of product.options) {
    const optionId = randomUUID();
    optionRows.push({
      id: optionId,
      product_id: productId,
      name: option.name,
      position: option.position,
    });

    for (const value of option.values) {
      const valueId = randomUUID();
      valueRows.push({
        id: valueId,
        option_id: optionId,
        value: value.value,
        position: value.position,
      });
      valueIdByOptionValue.set(`${option.name.toLowerCase()}::${value.value.toLowerCase()}`, {
        optionId,
        valueId,
      });
    }
  }

  const variantRows = [];
  const linkRows = [];

  for (const variant of product.variants) {
    const variantId = randomUUID();

    variantRows.push({
      id: variantId,
      product_id: productId,
      sku: variant.sku,
      barcode: variant.barcode,
      price: variant.price,
      compare_at_price: variant.compareAtPrice,
      cost_price: variant.costPrice,
      stock_qty: variant.stockQty,
      weight_grams: variant.weightGrams,
      material: variant.material,
      material_feel: variant.materialFeel,
      main_image_url: variant.mainImageUrl,
      additional_image_urls: variant.additionalImageUrls,
      ...flatOptionColumns(variant, product.options),
    });

    for (const { optionName, value } of variant.optionValues) {
      const ids = valueIdByOptionValue.get(`${optionName.toLowerCase()}::${value.toLowerCase()}`);
      if (!ids) continue; // validator already rejected unresolvable references
      linkRows.push({ variant_id: variantId, option_id: ids.optionId, value_id: ids.valueId });
    }
  }

  return { optionRows, valueRows, variantRows, linkRows };
}

async function writeChildren(productId, product) {
  const { optionRows, valueRows, variantRows, linkRows } = buildChildRows(productId, product);

  // Order is fixed by the foreign keys. Each table goes in one statement, which
  // Postgres applies atomically, so the exposed window is between statements
  // rather than between rows.
  await insertRows("product_options", optionRows);
  await insertRows("product_option_values", valueRows);
  await insertRows("product_variants", variantRows);
  await insertRows("product_variant_options", linkRows);

  return {
    options: optionRows.length,
    values: valueRows.length,
    variants: variantRows.length,
    links: linkRows.length,
  };
}

export { productRow };

/**
 * Brings an existing product's variants in line with the file, in place. Safe
 * to run again after stopping halfway: whatever it already did matches.
 */
async function updateChildren(productId, product) {
  // A file that names the product but none of its variants says nothing about them.
  if (product.variants.length === 0) return { counts: { variants: 0 }, warnings: [] };

  const { data: existing, error } = await supabase
    .from("product_variants")
    .select(["id", "sku", "stock_qty", ...FLAT_OPTION_COLUMNS].join(", "))
    .eq("product_id", productId);
  if (error) throw new Error(`product_variants lookup: ${error.message}`);

  const { optionRows, valueRows, variantRows, linkRows } = buildChildRows(productId, product);
  const matches = matchVariants(variantRows, existing);
  const warnings = [];

  // Options hold nothing but names, so they are simply rebuilt; their values
  // and the links to variants go with them.
  const cleared = await supabase.from("product_options").delete().eq("product_id", productId);
  if (cleared.error) throw new Error(`product_options delete: ${cleared.error.message}`);
  await insertRows("product_options", optionRows);
  await insertRows("product_option_values", valueRows);

  const locations = await stockLocations([...matches.values()].map((row) => row.id));

  for (const row of variantRows) {
    const match = matches.get(row.id);
    if (!match) continue;

    const { id, product_id, ...columns } = row;
    const patch = withoutEmpty(columns);
    // An option that is gone from the file has to go from the variant too.
    for (const column of FLAT_OPTION_COLUMNS) patch[column] = row[column];

    const held = locations.get(match.id) ?? [];
    if (patch.stock_qty !== undefined && held.length > 1) {
      // The file has one number and the seller splits it between places.
      delete patch.stock_qty;
      warnings.push(
        `${row.sku ?? "A variant"}: stock left as it was, because it is split between pickup locations`,
      );
    }

    const updated = await supabase.from("product_variants").update(patch).eq("id", match.id);
    if (updated.error) throw new Error(`product_variants update: ${updated.error.message}`);

    if (patch.stock_qty !== undefined && held.length === 1) {
      const moved = await supabase
        .from("product_variant_stock")
        .update({ quantity: patch.stock_qty })
        .eq("variant_id", match.id);
      if (moved.error) throw new Error(`product_variant_stock update: ${moved.error.message}`);
    }
  }

  await insertRows(
    "product_variants",
    variantRows.filter((row) => !matches.has(row.id)),
  );
  await insertRows(
    "product_variant_options",
    linkRows.map((link) => ({
      ...link,
      variant_id: matches.get(link.variant_id)?.id ?? link.variant_id,
    })),
  );

  // Last, so that stopping halfway never leaves the product with fewer
  // variants than it should have.
  const kept = new Set([...matches.values()].map((row) => row.id));
  const removed = existing.filter((row) => !kept.has(row.id)).map((row) => row.id);
  for (const ids of inBatches(removed)) {
    const deleted = await supabase.from("product_variants").delete().in("id", ids);
    if (deleted.error) throw new Error(`product_variants delete: ${deleted.error.message}`);
  }

  return {
    counts: {
      options: optionRows.length,
      values: valueRows.length,
      variants: variantRows.length,
      links: linkRows.length,
      variantsRemoved: removed.length,
    },
    warnings,
  };
}

/** Ids travel in the address, which has a length limit. */
function* inBatches(ids, size = 100) {
  for (let i = 0; i < ids.length; i += size) yield ids.slice(i, i + size);
}

/** Variant id -> its per-location stock rows. */
async function stockLocations(variantIds) {
  const byVariant = new Map();
  for (const ids of inBatches(variantIds)) {
    const { data, error } = await supabase
      .from("product_variant_stock")
      .select("variant_id")
      .in("variant_id", ids);
    if (error) throw new Error(`product_variant_stock lookup: ${error.message}`);
    for (const row of data)
      byVariant.set(row.variant_id, [...(byVariant.get(row.variant_id) ?? []), row]);
  }
  return byVariant;
}

/** Whether the product, as it now stands in the database, can be listed. */
async function savedIsComplete(productId, title) {
  const { data, error } = await supabase
    .from("product_variants")
    .select("price, main_image_url, weight_grams")
    .eq("product_id", productId);
  if (error) throw new Error(`product_variants lookup: ${error.message}`);
  return computeIsCompleteForPlanProduct({
    title,
    variants: data.map((v) => ({
      price: v.price,
      mainImageUrl: v.main_image_url,
      weightGrams: v.weight_grams,
    })),
  });
}

async function createProduct(product) {
  // Judged on the photos it actually ended up with, not the ones the file
  // pointed at.
  const isComplete = computeIsCompleteForPlanProduct(product);
  const { data, error } = await supabase
    .from("products")
    .insert(productRow({ ...product, isComplete }))
    .select("id")
    .single();
  if (error) throw new Error(`products insert: ${error.message}`);

  try {
    const counts = await writeChildren(data.id, product);
    return { productId: data.id, created: true, isComplete, counts, warnings: [] };
  } catch (err) {
    // Nothing of the seller's existed a moment ago, so removing the product is
    // clean: options, variants and their children all cascade from its row.
    const { error: cleanupError } = await supabase.from("products").delete().eq("id", data.id);
    if (cleanupError) {
      throw new Error(
        `${err.message} (and cleanup of the partial product failed: ${cleanupError.message})`,
      );
    }
    throw err;
  }
}

async function updateProduct(existing, product) {
  const productId = existing.id;

  let children;
  try {
    children = await updateChildren(productId, product);
  } catch (err) {
    // The product is the seller's and predates this import, so it is never
    // deleted. The common causes pass, so try once more.
    log.warn("Updating an existing product failed, retrying once", {
      productId,
      error: err.message,
    });
    try {
      children = await updateChildren(productId, product);
    } catch (retryError) {
      throw new Error(
        `${retryError.message}. This product was already in the store and may be half updated; importing the file again finishes it.`,
      );
    }
  }

  const isComplete = await savedIsComplete(productId, product.title ?? existing.title);
  const { error } = await supabase
    .from("products")
    .update(productPatch(product, isComplete))
    .eq("id", productId);
  if (error) throw new Error(`products update: ${error.message}`);

  return { productId, created: false, isComplete, ...children };
}

async function commitProduct(product, mediaCache) {
  // Photos are copied before anything is written.
  const { variants, warnings: mediaWarnings } = await rehostProductImages(product, mediaCache);
  const hosted = { ...product, variants };

  const existing = await findExistingProduct(hosted);
  const outcome = existing ? await updateProduct(existing, hosted) : await createProduct(hosted);
  return { ...outcome, warnings: [...mediaWarnings, ...outcome.warnings] };
}

/**
 * Reports each product through onProgress(result, warnings) as it lands.
 *
 * @returns {{ stoppedEarly: boolean }} true when time ran out with products left
 */
export async function executePlan(
  plan,
  { onProgress, isDone = () => false, outOfTime = () => false } = {},
) {
  const results = [];
  const mediaWarnings = [];
  // Shared across every product in the job, not per-product: a "lifestyle"
  // image reused across a seller's whole catalogue should be fetched and
  // uploaded to Bunny once, not once per product that references it.
  const mediaCache = createMediaCache();

  let stoppedEarly = false;

  for (const product of plan.products) {
    if (isDone(product.externalHandle)) continue; // an earlier run did this one
    if (outOfTime()) {
      stoppedEarly = true;
      break;
    }
    try {
      const outcome = await commitProduct(product, mediaCache);
      for (const warning of outcome.warnings) {
        mediaWarnings.push({ handle: product.externalHandle, warning });
      }
      results.push({
        handle: product.externalHandle,
        ok: true,
        productId: outcome.productId,
        action: outcome.created ? "created" : "updated",
        isComplete: outcome.isComplete,
        ...outcome.counts,
      });
    } catch (err) {
      log.error("Product import failed", { handle: product.externalHandle, error: err.message });
      results.push({ handle: product.externalHandle, ok: false, error: err.message });
    }

    if (onProgress) await onProgress(results.at(-1), mediaWarnings.splice(0));
  }

  return { stoppedEarly };
}

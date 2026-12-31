// Shopify product nodes -> the canonical plan shape.
//
// Produces exactly what csv/map.js produces, so the validated writer
// (csv/validate.js + csv/execute.js) is reused rather than reimplemented.
// That writer is the one place that knows about the dual option
// representation, per-product commits and cleanup on partial failure; a
// second copy of it for Shopify would be a second place to get that wrong.

import { collectOptions } from "../csv/map.js";
import { computeIsCompleteForPlanProduct } from "../lib/completeness.js";

const WEIGHT_TO_GRAMS = {
  GRAMS: 1,
  KILOGRAMS: 1000,
  OUNCES: 28.349523125,
  POUNDS: 453.59237,
};

/**
 * Shopify gives every product at least one option. A product with no real
 * variants gets a synthetic one — option "Title" with the single value
 * "Default Title" — which is an artifact of their data model, not something a
 * buyer ever chose.
 *
 * Importing it would put a "Title: Default Title" axis on the Oakmonte
 * product, which then shows up as a real (single-value) variant picker on the
 * storefront and rewrites every row key for nothing. Dropped here.
 */
function isSyntheticOption(name, value) {
  return name.toLowerCase() === "title" && value.toLowerCase() === "default title";
}

function toGrams(measurement) {
  const weight = measurement?.weight;
  if (!weight || weight.value == null) return null;
  const factor = WEIGHT_TO_GRAMS[weight.unit];
  if (!factor) return null;
  const grams = Number(weight.value) * factor;
  if (!isFinite(grams) || grams <= 0) return null;
  // 2dp, never a whole-gram round: "g" is 1:1, so rounding to an integer
  // silently zeroes any legitimately sub-gram weight. Same rule as the app's
  // parseWeightVolumeValueToGrams.
  return Math.round(grams * 100) / 100;
}

function toNumber(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return isFinite(n) ? n : null;
}

/** Shopify descriptions are HTML. description_short is a plain-text teaser. */
function toPlainText(html, limit) {
  if (!html) return null;
  const text = html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return limit && text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

function productImages(node) {
  const urls = [];
  const featured = node.featuredImage?.url;
  if (featured) urls.push(featured);
  for (const media of node.media?.nodes ?? []) {
    const url = media?.image?.url;
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

/**
 * @returns {{ products: Array, warnings: Array }}
 */
export function mapShopifyProductsToPlan(nodes, { storeId }) {
  const products = [];
  const warnings = [];

  for (const node of nodes) {
    const images = productImages(node);
    const parentMainImage = images[0] ?? null;

    const variants = (node.variants?.nodes ?? []).map((v) => {
      const optionValues = (v.selectedOptions ?? [])
        .filter((o) => o?.name && o?.value && !isSyntheticOption(o.name, o.value))
        .map((o) => ({ optionName: o.name, value: o.value }));

      return {
        sku: v.sku?.trim() || null,
        barcode: v.barcode?.trim() || null,
        price: toNumber(v.price),
        compareAtPrice: toNumber(v.compareAtPrice),
        costPrice: toNumber(v.inventoryItem?.unitCost?.amount),
        // Shopify reports inventory across all locations; Oakmonte's own
        // per-location rows are a seller decision made in the app, so this
        // lands as the legacy total in product_variants.stock_qty, which the
        // editor reads as a fallback when there are no location rows.
        stockQty: v.inventoryQuantity ?? null,
        weightGrams: toGrams(v.inventoryItem?.measurement),
        // Left for the seller to confirm — Shopify has no material field, and
        // guessing one from a title silently misdescribes a garment.
        material: null,
        materialFeel: null,
        mainImageUrl: v.image?.url ?? parentMainImage,
        additionalImageUrls: images.slice(1).length > 0 ? images.slice(1) : null,
        optionValues,
      };
    });

    const product = {
      storeId,
      // Verbatim gid string. Never slugified, never parsed to a number — this
      // is the reconciliation key.
      externalHandle: node.id,
      handle: node.handle ?? null,
      sourcePlatform: "shopify",
      title: node.title?.trim() || null,
      descriptionLong: toPlainText(node.descriptionHtml),
      descriptionShort: toPlainText(node.descriptionHtml, 300),
      brand: node.vendor?.trim() || null,
      productType: node.productType?.trim() || null,
      // Never guessed. A wrong category is harder to find and fix later than a
      // missing one; the source's own string lives in productType instead.
      categoryId: null,
      collections: [],
      // Publishing is a seller decision, never an importer's — regardless of
      // whether the product is active in Shopify.
      status: "draft",
      variants,
      options: collectOptions(variants),
      warnings: [],
    };

    if (variants.length === 0) {
      product.warnings.push(
        "Shopify returned no variants for this product; nothing purchasable was imported.",
      );
    }

    product.isComplete = computeIsCompleteForPlanProduct(product);
    products.push(product);

    for (const warning of product.warnings) {
      warnings.push({ handle: product.externalHandle, warning });
    }
  }

  return { products, warnings };
}

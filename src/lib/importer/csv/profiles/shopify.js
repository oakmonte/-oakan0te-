// Shopify. Two real export shapes exist and this profile covers both by
// aliasing both sets of column names onto the same canonical fields:
//
//  - the classic "Export products" CSV (Handle, Body (HTML), Variant SKU,
//    Variant Price, Variant Grams, Image Src, ...)
//  - Shopify's newer blank import template (URL handle, Description, SKU,
//    Price, Weight value (grams), Product image URL, ...)
//
// Both share the shape that matters most: only the FIRST row of a product
// carries Title, Vendor, Type, Tags, Option1 Name/Option2 Name/Option3 Name
// and the main image. Every row under it repeats the Handle and carries only
// that row's own variant data (SKU, price, option *values*) with the option
// *names* left blank. mapRowsToPlan's carry-forward (see readOptionSlots in
// map.js) is what makes that survive — without it, every variant past the
// first would lose its option axis.
//
// Photos: "Image Src" is the PRODUCT's gallery, one photo per row, on whichever
// rows happen to be free — the photo on a variant's row is not that variant's
// photo. Only "Variant Image" is. So the gallery is collected across all of a
// product's rows (galleryImage), and never read as a variant's own picture.

import { toText, toNumber, toInteger, toList, toSlug, toExternalId } from "../fields.js";

export const shopifyProfile = {
  id: "shopify",
  label: "Shopify product export / import template",
  sourcePlatform: "shopify",

  columns: {
    handle: ["handle", "url handle"],
    // Shopify's real product type — unlike Oakmonte's "Product Type" column,
    // which describes the ROW (Simple/variant). Read only from the parent row.
    rowType: ["type", "product type"],
    title: ["title"],
    descriptionLong: ["body html", "description"],
    descriptionShort: [], // no equivalent column — stays null, same as Oakmonte
    costPrice: ["cost per item"],
    price: ["variant price", "price"],
    compareAtPrice: ["variant compare at price", "compare at price"],
    stockQty: ["variant inventory qty", "inventory quantity"],
    // Shopify's weight columns are already in GRAMS, unlike Oakmonte's
    // kilogram column. The field is still called weightKg because map.js
    // hardcodes that lookup key — see coerce.weightGrams below, which is left
    // as an identity conversion rather than the *1000 the name implies.
    weightKg: ["variant grams", "weight value grams"],
    collections: ["tags", "product category", "google product category"],
    sku: ["variant sku", "sku"],
    barcode: ["variant barcode", "barcode"],
    brand: ["vendor"],
    option1Name: ["option1 name"],
    option1Value: ["option1 value"],
    option2Name: ["option2 name"],
    option2Value: ["option2 value"],
    option3Name: ["option3 name"],
    option3Value: ["option3 value"],
    mainImage: ["variant image", "variant image url"],
    additionalImages: [], // comes from galleryImage
    galleryImage: ["image src", "product image url"],
  },

  optionSlotCount: 3,

  // Shopify has no "this option slot is actually a variant property" concept
  // — Size/Color/Material all come through as real option axes there. Nothing
  // to lift.
  optionSlotsAsVariantFields: {},

  /**
   * Both Shopify shapes print Title only on a product's first row; every
   * variant/continuation row underneath leaves it blank. That is a more
   * reliable parent marker here than any row-type column, because neither
   * export actually has one.
   */
  isParentRow: (get, row) => Boolean(toText(get(row, "title"))),

  isVariantRow: (get, row) =>
    Boolean(
      get(row, "sku") || get(row, "price") || get(row, "option1Value") || get(row, "stockQty"),
    ),

  coerce: {
    handle: toSlug,
    externalHandle: toExternalId,
    title: toText,
    descriptionLong: toText,
    descriptionShort: toText,
    brand: toText,
    // Real product type, straight from Shopify's "Type" column — not the row
    // classifier that the same coerce.productType slot means for Oakmonte.
    productType: toText,
    collections: (v) => toList(v),
    sku: toText,
    barcode: toText,
    price: toNumber,
    compareAtPrice: toNumber,
    costPrice: toNumber,
    stockQty: toInteger,
    // Identity, not kgToGrams: Shopify's own numbers are already grams.
    weightGrams: (v) => toInteger(v),
    mainImage: toText,
    additionalImages: (v) => toList(v),
  },
};

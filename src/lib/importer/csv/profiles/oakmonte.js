// The Oakmonte universal template — the shape of custom_import_template.csv,
// which is also what a Bumpa export looks like.
//
// One trap worth naming: the "Product Type" column in this format holds
// `Simple` / `variant`, describing what the ROW is — it is not
// products.product_type. Shopify's CSV uses "Type" for the real product type,
// so this cannot be a global alias; it has to stay profile-local. Mapping it to
// products.product_type would fill every imported product's type with the word
// "Simple".

import { toText, toNumber, toInteger, kgToGrams, toList, toSlug, toExternalId } from "../fields.js";

export const oakmonteProfile = {
  id: "oakmonte",
  label: "Oakmonte universal template",
  sourcePlatform: "csv",

  columns: {
    handle: ["handle", "product handle", "slug", "product slug"],
    rowType: ["product type", "row type"],
    title: ["product title", "title", "name", "product name"],
    descriptionLong: ["description long", "description", "body html", "long description"],
    descriptionShort: [
      "description short max 300 characters",
      "description short",
      "short description",
    ],
    costPrice: ["cost price", "cost", "cost per item"],
    price: ["selling price", "price", "variant price"],
    compareAtPrice: ["compare at price", "compare price", "was price"],
    stockQty: ["stock qty", "stock", "quantity", "inventory qty", "variant inventory qty"],
    weightKg: ["weight kg", "weight"],
    collections: ["collections", "collection", "tags"],
    sku: ["sku", "variant sku"],
    barcode: ["barcode", "variant barcode", "ean", "upc"],
    brand: ["featured brand", "brand", "vendor"],
    option1Name: ["option1 type", "option1 name"],
    option1Value: ["option1 value"],
    option2Name: ["option2 type", "option2 name"],
    option2Value: ["option2 value"],
    option3Name: ["option3 type", "option3 name"],
    option3Value: ["option3 value"],
    mainImage: ["main image", "image src", "image", "image url"],
    additionalImages: ["additional images", "other images", "gallery"],
  },

  optionSlotCount: 3,

  /**
   * Option slots that are really variant columns rather than buyer-selectable
   * axes. Material is a property of the garment, not a choice — it belongs on
   * product_variants.material per the canonical schema, and leaving it as an
   * option would burn one of only three flat option slots.
   */
  optionSlotsAsVariantFields: {
    material: /^material$/i,
    materialFeel: /^material\s*feel$/i,
  },

  /**
   * Which rows carry product-level fields (title, descriptions, brand).
   *
   * Only trusts the row-type column when its value is actually from this
   * format's known vocabulary (Simple/variant). This profile's "product type"
   * alias is a common enough header that a file from an unrelated platform
   * (e.g. one whose "product_type" column holds "physical"/"digital") can
   * resolve onto it by accident via detectProfile. Treating any unrecognised
   * value as "row type absent" — rather than as a hard false — is what stops
   * that collision from silently dropping every product's title, description
   * and images while still importing its variants.
   */
  isParentRow: (get, row) => {
    const rowType = toText(get(row, "rowType"))?.toLowerCase();
    if (rowType === "simple") return true;
    if (rowType === "variant") return false;
    // No row-type column, or a value outside this format's vocabulary: first
    // row per handle wins, decided by the mapper, so treat every row as a
    // potential parent here.
    return true;
  },

  /**
   * A row is a purchasable variant if it carries commerce data. In this format
   * the `Simple` row is itself the base variant when the product has no
   * options, so parent and variant are not mutually exclusive.
   */
  isVariantRow: (get, row) =>
    Boolean(
      get(row, "sku") || get(row, "price") || get(row, "option1Value") || get(row, "stockQty"),
    ),

  /** canonical field -> value, applied after column resolution */
  coerce: {
    handle: toSlug,
    externalHandle: toExternalId,
    title: toText,
    descriptionLong: toText,
    descriptionShort: toText,
    brand: toText,
    productType: () => null, // no equivalent column in this format — seller fills it later
    collections: (v) => toList(v),
    sku: toText,
    barcode: toText,
    price: toNumber,
    compareAtPrice: toNumber,
    costPrice: toNumber,
    stockQty: toInteger,
    weightGrams: kgToGrams,
    mainImage: toText,
    additionalImages: (v) => toList(v),
  },
};

// Parts of the product form that are switched off for now (2026-10-10).
//
// Necessities (material, colours, weight, size chart, linked content) comes
// back once there are more sellers and the smart size chart is trained; tags
// with it. Everything behind these flags is still built and still saves what
// a draft already carries -- flip a flag to true and it's back on both the
// new and edit product pages, nothing else to undo.
//
// With Necessities off, a single-variant product's weight is its own optional
// row (DeliveryWeightRow); variant products set it on the last variant page.
// Left empty, delivery uses the category's typical weight (typical-weight.ts).
export const NECESSITIES_ENABLED = false;
export const TAGS_ENABLED = false;

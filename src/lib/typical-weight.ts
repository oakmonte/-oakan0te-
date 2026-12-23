// What a piece probably weighs in its parcel, when the seller hasn't said.
//
// Delivery used to assume 0.5 kg for every such piece -- and no seller had set
// a weight, so that was every parcel: heavy shoes were under-quoted (Shipbubble
// bills Oakmonte the difference) and three T-shirts were over-quoted.
//
// These are round working figures for ONE adult-size piece with light packing,
// leaning heavy on purpose, since only under-quoting costs anything. They were
// set by judgement, not weighed: correct them from Shipbubble's own billed
// weights as those come in. A weight the seller enters always wins.

/** For anything the lists below don't recognise. */
export const FALLBACK_WEIGHT_GRAMS = 500;

/** First match wins, so the specific ("dress shirt") sits above the general
 *  ("dress"). Whole words, with or without a plural s: "bag" finds "Bags", not
 *  "cabbage"; a hyphen, a space or nothing between words all match. */
const TYPICAL: { grams: number; words: string[] }[] = [
  // Small things whose names contain a bigger thing's.
  { grams: 100, words: ["keychain", "key ring", "bag charm", "phone case", "sticker"] },
  { grams: 300, words: ["dress shirt"] },
  { grams: 100, words: ["shoe lace", "shoelace", "hair clip", "hair tie", "scrunchie"] },

  // Footwear, boxed.
  { grams: 1800, words: ["boot", "doc marten", "timberland"] },
  { grams: 700, words: ["slide", "slipper", "slips", "easy slip", "flip flop", "sandal", "crocs"] },
  { grams: 1000, words: ["flats", "ballet", "espadrille"] },
  { grams: 1300, words: ["shoe", "sneaker", "trainer", "loafer", "oxford", "brogue", "derby"] },
  { grams: 1300, words: ["heel", "pump", "stiletto", "wedge", "mule", "footwear", "jordan"] },

  // Bags.
  { grams: 3000, words: ["suitcase", "luggage"] },
  { grams: 1000, words: ["backpack", "duffel", "duffle", "travel bag", "laptop bag"] },
  { grams: 300, words: ["wallet", "purse", "card holder", "cardholder", "clutch", "pouch"] },
  { grams: 300, words: ["tote"] },
  { grams: 800, words: ["bag", "handbag"] },

  // Outerwear and heavy clothes.
  { grams: 1500, words: ["overcoat", "trench", "puffer", "parka", "winter coat"] },
  { grams: 1200, words: ["suit", "tuxedo", "agbada", "aso ebi", "aso-ebi", "wedding", "gown"] },
  { grams: 900, words: ["jacket", "coat", "blazer", "varsity"] },
  {
    grams: 800,
    words: ["tracksuit", "two piece", "two-piece", "co-ord", "co ord set", "matching set"],
  },
  { grams: 750, words: ["hoodie", "sweatshirt", "sweater", "cardigan", "jumper", "pullover"] },
  { grams: 800, words: ["jean", "denim", "cargo"] },
  {
    grams: 800,
    words: ["iro", "senator", "kaftan", "caftan", "boubou", "bubu", "abaya", "wrapper"],
  },
  { grams: 500, words: ["jumpsuit", "playsuit", "romper", "dungaree", "overall"] },

  // Light clothes.
  { grams: 350, words: ["shorts"] },
  { grams: 550, words: ["jogger", "sweatpant", "trouser", "pant", "chino", "palazzo"] },
  {
    grams: 200,
    words: ["bikini", "swimsuit", "swimwear", "bodysuit", "lingerie", "underwear", "bra", "boxer"],
  },
  { grams: 200, words: ["legging", "tights", "sock", "brief", "panties"] },
  { grams: 200, words: ["tank", "crop top", "camisole", "vest", "singlet"] },
  { grams: 500, words: ["dress"] },
  { grams: 400, words: ["skirt"] },
  { grams: 300, words: ["t-shirt", "tshirt", "tee", "polo", "jersey", "shirt", "blouse", "top"] },
  { grams: 300, words: ["pyjama", "pajama", "nightwear", "sleepwear"] },

  // Accessories.
  { grams: 250, words: ["cap", "hat", "beanie", "headwear", "head wear", "fila", "gele", "durag"] },
  { grams: 250, words: ["scarf", "shawl", "hijab", "tie", "belt", "glove"] },
  { grams: 250, words: ["glasses", "sunglasses", "eyewear", "watch", "wristwatch", "smartwatch"] },
  {
    grams: 150,
    words: ["jewelry", "jewellery", "necklace", "bracelet", "ring", "earring", "anklet", "charm"],
  },
  { grams: 400, words: ["wig", "hair extension", "bundles"] },

  // Beauty: glass and liquid.
  {
    grams: 600,
    words: [
      "perfume",
      "parfum",
      "fragrance",
      "cologne",
      "eaux de toilette",
      "edp",
      "edt",
      "body mist",
    ],
  },
  {
    grams: 600,
    words: ["air freshener", "air refreshment", "air refreshement", "diffuser", "candle"],
  },
  { grams: 500, words: ["lotion", "body butter", "shampoo", "conditioner", "body wash", "scrub"] },
  { grams: 200, words: ["lip", "mascara", "foundation", "powder", "serum", "makeup", "nail"] },
];

const MATCHERS = TYPICAL.map(({ grams, words }) => ({
  grams,
  pattern: new RegExp(
    `(?:^|[^a-z0-9])(?:${words.map((w) => w.replace(/[-\s]/g, "[-\\s]?")).join("|")})(?:s|es)?(?![a-z0-9])`,
    "i",
  ),
}));

function match(text: string | null | undefined): number | null {
  if (!text) return null;
  return MATCHERS.find((m) => m.pattern.test(text))?.grams ?? null;
}

/** `productType` is products.product_type: the category's name, or
 *  "Beauty › Air freshener" for one the seller typed (categories.ts). Its own
 *  last part says more than the branch it hangs from. The title is only asked
 *  when the category says nothing ("Fashion", or none picked). */
export function typicalWeightGrams(
  productType: string | null | undefined,
  title?: string | null,
): number {
  const leaf = productType?.split(" › ").at(-1);
  return match(leaf) ?? match(title) ?? FALLBACK_WEIGHT_GRAMS;
}

/** The weight a piece is delivered at: the seller's own, or the typical one. */
export function deliveryWeightGrams(
  own: number | null | undefined,
  productType: string | null | undefined,
  title?: string | null,
): number {
  return own && own > 0 ? own : typicalWeightGrams(productType, title);
}

/** Quick picks on the product form's Weight page. */
export const WEIGHT_PRESETS: { label: string; grams: number }[] = [
  { label: "T-shirt", grams: 300 },
  { label: "Dress", grams: 500 },
  { label: "Jeans", grams: 800 },
  { label: "Hoodie", grams: 750 },
  { label: "Slides", grams: 700 },
  { label: "Shoes", grams: 1300 },
  { label: "Bag", grams: 800 },
  { label: "Perfume", grams: 600 },
  { label: "Jewellery", grams: 150 },
];

/** "750 g", "1.3 kg". */
export function formatGrams(grams: number): string {
  return grams >= 1000 ? `${Number((grams / 1000).toFixed(2))} kg` : `${grams} g`;
}

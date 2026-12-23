import { describe, expect, test } from "bun:test";
import {
  deliveryWeightGrams,
  FALLBACK_WEIGHT_GRAMS,
  formatGrams,
  typicalWeightGrams,
} from "./typical-weight";

describe("typicalWeightGrams", () => {
  test("goes by the category the seller picked", () => {
    expect(typicalWeightGrams("T-Shirts")).toBe(300);
    expect(typicalWeightGrams("Formal Shoes")).toBe(1300);
    expect(typicalWeightGrams("Perfume Extracts")).toBe(600);
    expect(typicalWeightGrams("Handbags")).toBe(800);
  });

  test("tells names inside names apart", () => {
    expect(typicalWeightGrams("Dress Shirts")).toBe(300);
    expect(typicalWeightGrams("Shirt Dresses")).toBe(500);
    expect(typicalWeightGrams("Keychains & Bag Charms")).toBe(100);
    expect(typicalWeightGrams("Cabbage")).toBe(FALLBACK_WEIGHT_GRAMS);
  });

  test("a typed category counts by its own words, not its branch", () => {
    expect(typicalWeightGrams("Beauty & Personal Care › Bag")).toBe(800);
    expect(typicalWeightGrams("Jewelry › Charms")).toBe(150);
  });

  test("the title only fills in when the category says nothing", () => {
    expect(typicalWeightGrams("Fashion", "Brown leather sandal")).toBe(700);
    expect(typicalWeightGrams(null, "Black and neon tank top")).toBe(200);
    expect(typicalWeightGrams(null, "Topperman Palm Slips")).toBe(700);
    expect(typicalWeightGrams("Slip Dresses", "Satin")).toBe(500);
    expect(typicalWeightGrams("T-Shirts", "Boot camp")).toBe(300);
    expect(typicalWeightGrams(null, null)).toBe(FALLBACK_WEIGHT_GRAMS);
  });
});

test("the seller's own weight always wins; an empty or zero one doesn't", () => {
  expect(deliveryWeightGrams(420, "Boots")).toBe(420);
  expect(deliveryWeightGrams(null, "Boots")).toBe(1800);
  expect(deliveryWeightGrams(0, "Boots")).toBe(1800);
});

test("formatGrams", () => {
  expect(formatGrams(750)).toBe("750 g");
  expect(formatGrams(1300)).toBe("1.3 kg");
  expect(formatGrams(2000)).toBe("2 kg");
});

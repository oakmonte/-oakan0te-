import { describe, expect, test } from "bun:test";
import { coverCrop, photoHeight, pictureFileName, wrapText } from "./product-picture";

const measure = (s: string) => [...s].length; // One unit per character.

describe("a product picture", () => {
  test("keeps the photo's shape, between square and 4:5", () => {
    expect(photoHeight(1000, 1100)).toBe(1188);
    expect(photoHeight(1600, 900)).toBe(1080);
    expect(photoHeight(900, 1600)).toBe(1350);
  });

  test("fills the box without stretching the photo", () => {
    const { sx, sy, sw, sh } = coverCrop(900, 1600, 1080, 1350);
    expect(sw / sh).toBeCloseTo(1080 / 1350);
    expect([sx, sw]).toEqual([0, 900]);
    expect(sy * 2 + sh).toBeCloseTo(1600);
  });

  test("long names wrap, then end in a …", () => {
    expect(wrapText("Palm slides", 20, 2, measure)).toEqual(["Palm slides"]);
    expect(wrapText("Hand made leather palm slides", 12, 2, measure)).toEqual([
      "Hand made",
      "leather pal…",
    ]);
    expect(wrapText("", 12, 2, measure)).toEqual([]);
  });

  test("a word too long for a line is broken, never overflows", () => {
    for (const line of wrapText("Supercalifragilistic slides", 8, 2, measure)) {
      expect(measure(line)).toBeLessThanOrEqual(8);
    }
  });

  test("file names are plain", () => {
    expect(pictureFileName("Àṣọ òkè / Set #2")).toMatch(/^[a-z0-9-]+\.jpg$/);
    expect(pictureFileName("👗")).toBe("product.jpg");
  });
});

import { describe, expect, test } from "bun:test";
import { createInitialEditState } from "./edit-types";
import { parseCustomizationRow } from "./useThemeCustomization";

const row = (text: unknown) => ({
  layout_id: "editorial",
  logo_mode: "image",
  logo_image_url: null,
  slideshow_image_urls: null,
  text,
  text_fonts: null,
  hidden_blocks: null,
  sticky_bottom: null,
});

describe("product tiles: no cards by default (2026-12-16)", () => {
  test("a store that never saved shows no cards", () => {
    expect(createInitialEditState().plainTiles).toBe(true);
    expect(parseCustomizationRow(row(null)).plainTiles).toBe(true);
  });

  test("the old _plain:false (written on every save) no longer means cards", () => {
    expect(parseCustomizationRow(row({ _plain: false })).plainTiles).toBe(true);
    expect(parseCustomizationRow(row({ _plain: true })).plainTiles).toBe(true);
  });

  test("a seller who picks cards keeps them", () => {
    expect(parseCustomizationRow(row({ _cards: true })).plainTiles).toBe(false);
    expect(parseCustomizationRow(row({ _cards: false })).plainTiles).toBe(true);
  });

  test("the setting keys never leak into the seller's text", () => {
    const parsed = parseCustomizationRow(row({ _plain: false, _cards: true, tagline: "Hi" }));
    expect(parsed.text).toEqual({ tagline: "Hi" } as never);
  });
});

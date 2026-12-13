import { describe, expect, test } from "bun:test";
import { hasApostrophe, withoutApostrophes } from "./store-name";
import { supportMessageKind } from "./chat/model";

describe("store names", () => {
  test("drops straight and curly apostrophes", () => {
    expect(withoutApostrophes("Chloe's Closet")).toBe("Chloes Closet");
    expect(withoutApostrophes("Chloe’s Closet")).toBe("Chloes Closet");
    expect(withoutApostrophes("Ebenezer Collective")).toBe("Ebenezer Collective");
  });

  test("hasApostrophe is stable across calls", () => {
    expect(hasApostrophe("Tola's")).toBe(true);
    expect(hasApostrophe("Tola's")).toBe(true);
    expect(hasApostrophe("Tolas")).toBe(false);
  });
});

describe("supportMessageKind", () => {
  test("text, photo and voice note", () => {
    expect(supportMessageKind({ media_path: null, media_meta: null })).toBe("text");
    expect(supportMessageKind({ media_path: "support/u/a.jpg", media_meta: null })).toBe("image");
    expect(supportMessageKind({ media_path: "support/u/a.m4a", media_meta: null })).toBe("audio");
    expect(
      supportMessageKind({ media_path: "support/u/a.bin", media_meta: { kind: "audio" } }),
    ).toBe("audio");
  });
});

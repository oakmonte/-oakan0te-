import { describe, expect, test } from "bun:test";
import { CENTRE_FOCUS, canPan, coverCrop, panFocus } from "./cover-photo";

describe("coverCrop", () => {
  test("a landscape photo into a 9:16 frame keeps full height and crops the sides", () => {
    const crop = coverCrop(1920, 1440, 720, 1280, CENTRE_FOCUS);
    expect(crop.sh).toBe(1440);
    expect(crop.sw).toBeCloseTo(810);
    expect(crop.sx).toBeCloseTo((1920 - 810) / 2);
    expect(crop.sy).toBe(0);
  });

  test("focus slides the crop to either edge and no further", () => {
    expect(coverCrop(1920, 1440, 720, 1280, { x: 0, y: 0.5 }).sx).toBe(0);
    const right = coverCrop(1920, 1440, 720, 1280, { x: 1, y: 0.5 });
    expect(right.sx + right.sw).toBeCloseTo(1920);
    expect(coverCrop(1920, 1440, 720, 1280, { x: 3, y: 0.5 }).sx).toBeCloseTo(1920 - 810);
  });

  test("a tall photo into a square frame crops top and bottom", () => {
    const crop = coverCrop(1080, 1920, 1080, 1080, { x: 0.5, y: 0.25 });
    expect(crop.sw).toBe(1080);
    expect(crop.sh).toBe(1080);
    expect(crop.sx).toBe(0);
    expect(crop.sy).toBeCloseTo((1920 - 1080) * 0.25);
  });

  test("a photo already the frame's shape is used whole", () => {
    expect(coverCrop(900, 1600, 720, 1280, { x: 0.9, y: 0.1 })).toEqual({
      sx: 0,
      sy: 0,
      sw: 900,
      sh: 1600,
    });
  });
});

describe("panFocus", () => {
  // A 4:3 photo in a 9:16 box 180x320 is drawn 426.67x320: 246.67px to spare.
  test("dragging right shows more of the left", () => {
    const next = panFocus(CENTRE_FOCUS, 50, 0, 1920, 1440, 180, 320);
    expect(next.x).toBeCloseTo(0.5 - 50 / (426.6667 - 180), 3);
    expect(next.y).toBe(0.5);
  });

  test("never drags the photo's edge inside the frame", () => {
    expect(panFocus(CENTRE_FOCUS, 5000, 0, 1920, 1440, 180, 320).x).toBe(0);
    expect(panFocus(CENTRE_FOCUS, -5000, 0, 1920, 1440, 180, 320).x).toBe(1);
  });

  test("the axis with nothing to spare stays centred", () => {
    expect(panFocus({ x: 0.5, y: 0.2 }, 0, 80, 1920, 1440, 180, 320).y).toBe(0.5);
  });
});

test("canPan only when the shapes differ", () => {
  expect(canPan(1080, 1920, 9 / 16)).toBe(false);
  expect(canPan(1920, 1440, 9 / 16)).toBe(true);
});

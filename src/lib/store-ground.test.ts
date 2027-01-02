import { expect, test } from "bun:test";
import { groundOfTheme } from "@/components/store-themes/theme-ground";
import { THEMES } from "@/components/store-themes/types";
import { pageColors } from "./store-ground";

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (rgb: number[]) => {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("checkout reads on every theme's colour", () => {
  for (const { id } of THEMES) {
    const { bg, ink, bad } = pageColors(groundOfTheme(id));
    expect([id, bg]).toEqual([id, groundOfTheme(id)]);
    const ground = channels(bg);
    const faded = channels(ink).map((v, i) => v * 0.55 + ground[i] * 0.45);
    expect([id, contrast(channels(ink), ground) >= 7]).toEqual([id, true]);
    expect([id, contrast(faded, ground) >= 3.5]).toEqual([id, true]);
    expect([id, contrast(channels(bad), ground) >= 4]).toEqual([id, true]);
  }
});

test("an unknown store's checkout is black with white text", () => {
  expect(pageColors(null)).toMatchObject({ bg: "#000000", ink: "#ffffff" });
  expect(pageColors("url(x)")).toMatchObject({ bg: "#000000", ink: "#ffffff" });
});

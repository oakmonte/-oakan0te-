// Google Play phone screenshots of public Oakmonte pages, at Pixel 7 width.
// Run from the repo root:
//   node native/play-listing/capture-screenshots.mjs
//   py -3 -I native/play-listing/make-assets.py   (normalises them to 1080x1920 RGB)
// Uses the Playwright Chromium already installed for e2e (never downloads one).
// No sign-in, no form input, nothing accepted: it only loads public pages and
// taps a storefront tab.
//
// Why not the full Pixel 7 screen (412x915): that's 20:9, and Play rejects a
// screenshot whose long side is more than twice its short side (2402/1082 = 2.22).
// So: Pixel 7 width and density (412 CSS px, 2.625x), 9:16 height (732 CSS px)
// -> 1082x1922, which make-assets.py resizes to exactly 1080x1920.
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// [url, CSS-pixel scroll offset, optional storefront tab to tap (its aria-label)]
const SHOTS = [
  ["https://oakmonte.store/", 0],
  ["https://oakmonte.store/shop/doomn", 0],
  ["https://oakmonte.store/shop/doomn", 915],
  ["https://oakmonte.store/shop/doomn", 0, "Home"], // "Home" is the video feed tab
];

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 412, height: 732 },
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
});

let n = 0;
for (const [url, scrollY, tab] of SHOTS) {
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(2500); // let fonts, hero media and entry animations settle
  if (tab) {
    // Only a navigation tab on a public page: no form, no sign-in.
    await page.getByRole("button", { name: tab, exact: true }).first().click({ timeout: 10_000 });
    await page.waitForTimeout(4000); // first video frame
  }
  if (scrollY) {
    await page.evaluate((y) => window.scrollTo(0, y), scrollY);
    await page.waitForTimeout(1500);
  }
  const file = path.join(HERE, `screenshot-${++n}.png`);
  await page.screenshot({ path: file });
  console.log(file, "<-", url, scrollY ? `(scrolled ${scrollY}px)` : "", tab ? `(${tab} tab)` : "");
  await page.close();
}
await browser.close();

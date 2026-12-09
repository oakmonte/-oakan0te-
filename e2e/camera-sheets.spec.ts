import { devices, expect, test, type Page } from "@playwright/test";
import path from "node:path";

// A screenshot sweep of the camera / after-shot bottom sheets (CameraPanel and
// everything built on it, plus the photo editor's Adjust sheet), for design
// work: PNGs into e2e/screens/camera-sheets/.
//
//   STUDIO_MEDIA  a folder with clip.jpg (portrait) and photo.jpg (landscape)
//   STUDIO_URL    the dev server, if it isn't the config's :8080
//   SHOT          a prefix for the file names (default "after")
//
//   STUDIO_MEDIA=C:/path/to/media bunx playwright test camera-sheets --project=iphone

const media = process.env.STUDIO_MEDIA;
test.skip(!media, "STUDIO_MEDIA not set");
const baseURL = process.env.STUDIO_URL ?? "http://localhost:8080";
test.use({ baseURL });
test.setTimeout(120_000);

const tag = process.env.SHOT ?? "after";
const file = (name: string) => path.join(media ?? "", name);

async function shot(page: Page, name: string, project: string) {
  await page.screenshot({ path: `e2e/screens/camera-sheets/${project}-${tag}-${name}.png` });
}

// The sound library needs a signed-in seller; a canned answer shows the list.
async function fakeSounds(page: Page) {
  await page.route("**/api/sounds**", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        tracks: [
          ["Sunday Morning Walk", "Kevin Lane", 142, "CC BY 4.0"],
          ["Lagos Night Drive", "Ada Okafor", 95, "CC0"],
          ["Soft Linen", null, 188, "Public domain"],
          ["Market Day (instrumental version)", "The Long Name Collective", 231, "CC BY-SA 3.0"],
          ["Golden Hour", "Mira", 61, "CC BY 3.0"],
          ["Paper Planes", "Tunde B.", 120, "CC0"],
        ].map(([title, artist, seconds, licence], i) => ({
          id: `fake:${i}`,
          provider: "wikimedia",
          title,
          artist,
          durationSeconds: seconds,
          streamUrl: "data:audio/mpeg;base64,",
          sizeBytes: null,
          licence: { name: licence, url: null, attributionRequired: false },
          sourceUrl: "https://example.com",
        })),
      }),
    }),
  );
}

async function openPhotoEditor(page: Page, photo = "clip.jpg") {
  await page.goto("/create/photo-editor");
  await page.waitForLoadState("networkidle");
  // A click before hydration goes nowhere; ask again rather than fail on it.
  const device = page.getByRole("button", { name: "Upload from Device" });
  for (let attempt = 1; ; attempt++) {
    await page.getByRole("button", { name: "Add photos to begin" }).click();
    try {
      await device.waitFor({ timeout: 5_000 });
      const chooser = page.waitForEvent("filechooser", { timeout: 8_000 });
      await device.click();
      await (await chooser).setFiles(file(photo));
      break;
    } catch (err) {
      if (attempt === 3) throw err;
    }
  }
  await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeEnabled({
    timeout: 20_000,
  });
}

test("photo editor: filters, adjust, sound", async ({ page }, info) => {
  const p = info.project.name;
  await fakeSounds(page);
  await openPhotoEditor(page);
  await shot(page, "0-editor", p);

  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.waitForTimeout(500);
  await shot(page, "1-filters", p);
  await page.getByRole("button", { name: "Vivid", exact: true }).first().click();
  await page.waitForTimeout(400);
  await shot(page, "2-filters-picked", p);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);

  await page.getByRole("button", { name: "Adjust", exact: true }).click();
  await page.waitForTimeout(500);
  await shot(page, "3-adjust", p);
  await page.keyboard.press("Escape");
  await page.mouse.click(195, 120);
  await page.waitForTimeout(500);

  await page.getByRole("button", { name: /sound/i }).first().click();
  await page.waitForTimeout(900);
  await shot(page, "4-sound", p);
});

// The camera needs a camera: Chromium's fake device stands in for one. It
// launches its own browser so the flags don't leak into the WebKit project.
test("camera: ratio, timer, layout, filters", async ({ playwright }, info) => {
  const p = info.project.name;
  const browser = await playwright.chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  });
  try {
    const context = await browser.newContext({
      ...devices["Pixel 7"],
      baseURL,
      permissions: ["camera", "microphone"],
    });
    const page = await context.newPage();
    await page.goto("/create");
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("button", { name: "Ratio" })).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    await shot(page, "c0-camera", p);

    for (const [button, name] of [
      ["Ratio", "c1-ratio"],
      ["Timer", "c2-timer"],
      ["Layout", "c3-layout"],
      [/filters/i, "c4-filters"],
    ] as const) {
      await page.getByRole("button", { name: button }).first().click();
      await page.waitForTimeout(600);
      await shot(page, name, p);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
    }
  } finally {
    await browser.close();
  }
});

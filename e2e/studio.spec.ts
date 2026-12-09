import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

// A screenshot sweep of the video editor's panels ("Edit clips" / New video),
// for design work: one PNG per panel per device into e2e/screens/studio/.
//
// Needs two things the repo doesn't ship, both given as environment:
//   STUDIO_MEDIA  a folder with clip.jpg (portrait, the video's one clip) and
//                 photo.jpg (landscape, used as the cover photo)
//   STUDIO_URL    the dev server, if it isn't the config's :8080
//
//   STUDIO_MEDIA=C:/path/to/media bunx playwright test studio --project=iphone

const media = process.env.STUDIO_MEDIA;
test.skip(!media, "STUDIO_MEDIA not set");
test.use({ baseURL: process.env.STUDIO_URL ?? "http://localhost:8080" });
test.setTimeout(90_000);

const file = (name: string) => path.join(media ?? "", name);

async function shot(page: Page, name: string, project: string) {
  await page.screenshot({ path: `e2e/screens/studio/${project}-${name}.png` });
}

async function openEditor(page: Page, clips = ["clip.jpg"]) {
  await page.goto("/create/studio");
  // A file set before React hydrates goes nowhere, and a cold dev server
  // takes a while to get there.
  await page.waitForLoadState("networkidle");
  // Even then, the first run against a cold server can click a button whose
  // handler isn't attached yet. Ask again rather than fail on it.
  for (let attempt = 1; ; attempt++) {
    const chooser = page.waitForEvent("filechooser", { timeout: 8_000 });
    await page.getByRole("button", { name: "From your phone" }).click();
    try {
      await (await chooser).setFiles(clips.map(file));
      break;
    } catch (err) {
      if (attempt === 3) throw err;
    }
  }
  await expect(page.getByRole("button", { name: "Cover" })).toBeVisible({ timeout: 20_000 });
}

test("cover", async ({ page }, info) => {
  await openEditor(page);
  await page.getByRole("button", { name: "Cover" }).click();
  await expect(page.getByRole("radio", { name: "Video frame" })).toBeChecked();
  await shot(page, "cover-1-open", info.project.name);

  await page.getByRole("button", { name: "Use this frame" }).click();
  await expect(page.getByText("This frame is your cover")).toBeVisible();
  await shot(page, "cover-2-frame", info.project.name);

  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("radio", { name: "Your photo" }).click();
  await (await chooser).setFiles(file("photo.jpg"));
  await expect(page.getByRole("radio", { name: "Your photo" })).toBeChecked();
  const photo = page.getByAltText(/^Your cover photo/);
  await expect(photo).toBeVisible();
  await shot(page, "cover-3-photo", info.project.name);

  // Drag the photo right: the crop should slide towards its left edge.
  const box = (await photo.boundingBox())!;
  const before = await photo.evaluate((el) => getComputedStyle(el).objectPosition);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  const after = await photo.evaluate((el) => getComputedStyle(el).objectPosition);
  expect(after).not.toBe(before);
  await shot(page, "cover-4-dragged", info.project.name);

  // Back to the frame: the photo leaves the preview and the frame is in use.
  await page.getByRole("radio", { name: "Video frame" }).click();
  await expect(page.getByAltText(/^Your cover photo/)).toHaveCount(0);
  await expect(page.getByText("This frame is your cover")).toBeVisible();
});

// Chromium only: WebKit here has no video encoder, so Next can't render.
test("a cover photo goes out as the poster, cropped to the frame", async ({ page }, info) => {
  test.skip(info.project.name !== "android", "needs WebCodecs");
  await openEditor(page);
  await page.getByRole("button", { name: "Cover" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("radio", { name: "Your photo" }).click();
  await (await chooser).setFiles(file("photo.jpg"));
  // All the way to the photo's left edge.
  const photo = page.getByAltText(/^Your cover photo/);
  const box = (await photo.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 200, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Continue to publish" }).click();
  await expect(page.getByText("New post")).toBeVisible({ timeout: 60_000 });
  // The post tile on the publish screen, which shows the poster.
  const poster = page.locator(".w-48 img").first();
  await expect(poster).toBeVisible();
  const size = await poster.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    // photo.jpg has a red block from x=100..700 of 1600: at the far left of
    // the crop, a quarter of the way across sits inside it.
    const [r, g, b] = ctx.getImageData(
      Math.round(c.width * 0.4),
      Math.round(c.height / 2),
      1,
      1,
    ).data;
    return { w: img.naturalWidth, h: img.naturalHeight, r, g, b };
  });
  expect(size.w / size.h).toBeCloseTo(9 / 16, 2);
  expect(size.r).toBeGreaterThan(150);
  expect(size.g).toBeLessThan(90);
  await shot(page, "cover-5-publish", info.project.name);
});

test("every panel", async ({ page }, info) => {
  const p = info.project.name;
  // Two clips, so there's a cut for a transition.
  await openEditor(page, ["clip.jpg", "clip.jpg"]);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const done = () => button("Done").click();
  await shot(page, "panel-00-toolbar", p);

  await button("Sound").click();
  await shot(page, "panel-01-sound", p);
  await button("Voiceover").click();
  await shot(page, "panel-02-voiceover", p);
  await done();
  await done();

  await button("Text").click();
  await page.getByLabel("Text to add").fill("Linen two-piece");
  await shot(page, "panel-03-text-add", p);
  await button("Add text").click();
  await expect(page.getByRole("tab", { name: "Style" })).toBeVisible();
  await page.getByLabel("Text", { exact: true }).blur();
  await shot(page, "panel-04-text-style", p);
  await page.getByRole("tab", { name: "Timing" }).click();
  await shot(page, "panel-05-text-timing", p);
  await page.getByRole("tab", { name: "Entrance" }).click();
  await shot(page, "panel-06-text-entrance", p);
  await button("Delete this text").click();
  await expect(page.getByText("Delete?")).toBeVisible();
  await shot(page, "panel-07-text-delete-armed", p);
  await done();

  const stickers = page.waitForEvent("filechooser");
  await button("Stickers").click();
  await (await stickers).setFiles(file("photo.jpg"));
  await expect(page.getByRole("tab", { name: "Timing" })).toBeVisible();
  await shot(page, "panel-08-sticker", p);
  await done();

  await button("Canvas").click();
  const guides = button("Guides");
  await guides.click();
  await expect(guides).toHaveAttribute("aria-pressed", "true");
  await shot(page, "panel-09-canvas", p);
  await guides.click();
  await done();

  await button("Edit").click();
  await expect(button("Speed")).toBeVisible();
  await shot(page, "panel-10-clip-toolbar", p);
  for (const [tool, name] of [
    ["Speed", "11-speed"],
    ["Volume", "12-volume"],
    ["Filters", "13-filters"],
    ["Adjust", "14-adjust"],
    ["Zoom", "15-zoom"],
  ] as const) {
    await button(tool).click();
    await shot(page, `panel-${name}`, p);
    await done();
  }
  await button("Delete").click();
  await shot(page, "panel-16-clip-delete-armed", p);
  await page.waitForTimeout(3200);
  await button("Move right").click();
  await button("Transition").click();
  await shot(page, "panel-17-transition", p);
  await page.getByRole("button", { name: "Fade" }).click();
  await shot(page, "panel-18-transition-picked", p);
});

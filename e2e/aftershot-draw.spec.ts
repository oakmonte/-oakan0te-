import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

// Screenshot sweep of the after-shot Draw tool, hosted by the photo editor
// (which needs no capture), for design work: PNGs into e2e/screens/aftershot-draw/.
//
//   STUDIO_MEDIA=C:/path/to/media STUDIO_URL=http://localhost:8093 \
//     bunx playwright test aftershot-draw --project=iphone

const media = process.env.STUDIO_MEDIA;
test.skip(!media, "STUDIO_MEDIA not set");
test.use({ baseURL: process.env.STUDIO_URL ?? "http://localhost:8080" });
test.setTimeout(90_000);

const file = (name: string) => path.join(media ?? "", name);

async function shot(page: Page, name: string, project: string) {
  await page.screenshot({ path: `e2e/screens/aftershot-draw/${project}-${name}.png` });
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
  await expect(page.getByRole("button", { name: "Draw", exact: true })).toBeEnabled({
    timeout: 20_000,
  });
}

async function stroke(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 12 });
  await page.mouse.up();
}

test("draw", async ({ page }, info) => {
  const p = info.project.name;
  await openPhotoEditor(page);
  await page.getByRole("button", { name: "Draw", exact: true }).click();
  await expect(page.getByRole("button", { name: "Done" })).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, "1-open", p);

  const vp = page.viewportSize()!;
  const cx = vp.width / 2;
  const cy = vp.height / 2 - 60;
  await stroke(page, [cx - 100, cy - 60], [cx + 80, cy - 20]);

  // The live stroke starts under the finger (it used to render offset by the
  // media box's own position inside the photo editor).
  const first = await page.locator("[data-draw-surface] polyline").first().boundingBox();
  expect(first).not.toBeNull();
  expect(Math.abs(first!.x - (cx - 100))).toBeLessThan(8);
  expect(Math.abs(first!.y - (cy - 60))).toBeLessThan(8);

  await page.getByRole("radio", { name: "Red" }).click();
  await page.getByRole("radio", { name: "Thick brush" }).click();
  await page.getByRole("radio", { name: "Neon" }).click();
  await stroke(page, [cx - 80, cy + 40], [cx + 100, cy + 90]);
  await page.waitForTimeout(200);
  await shot(page, "2-strokes", p);

  // A stroke can be more than one polyline (Neon paints a glow and a core),
  // so count against what two strokes draw rather than assuming one each.
  const lines = page.locator("[data-draw-surface] polyline");
  const both = await lines.count();
  expect(both).toBeGreaterThan(0);

  // Undo takes the last stroke off.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(lines).toHaveCount(both / 2);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(lines).toHaveCount(both);

  // Clear all is two taps.
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page.getByRole("button", { name: "Tap again to clear all" })).toBeVisible();
  await shot(page, "3-clear-armed", p);
  await expect(lines).toHaveCount(both);
  await page.getByRole("button", { name: "Tap again to clear all" }).click();
  await expect(page.locator("[data-draw-surface] polyline")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(lines).toHaveCount(both);

  await page.getByRole("radio", { name: "Eraser" }).click();
  await shot(page, "4-eraser", p);

  // Back gesture keeps the drawing and closes the tool.
  await page.goBack();
  await expect(page.getByRole("button", { name: "Done" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Draw", exact: true })).toBeVisible();
  await shot(page, "5-after-back", p);
});

import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

// Screenshots of the after-shot Text tool. "before" was the pre-redesign pass
// (its selectors no longer exist); "after" checks the redesign.

const media = process.env.STUDIO_MEDIA;
test.skip(!media, "STUDIO_MEDIA not set");
test.use({ baseURL: process.env.STUDIO_URL ?? "http://localhost:8080" });
test.setTimeout(90_000);

const file = (name: string) => path.join(media ?? "", name);

async function shot(page: Page, name: string, project: string) {
  await page.screenshot({ path: `e2e/screens/aftershot-text/${project}-${name}.png` });
}

async function openPhotoEditor(page: Page, photo = "clip.jpg") {
  await page.goto("/create/photo-editor");
  await page.waitForLoadState("networkidle");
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
  await expect(page.getByRole("button", { name: "Text", exact: true })).toBeEnabled({
    timeout: 20_000,
  });
}

test("after", async ({ page }, info) => {
  const p = info.project.name;
  await openPhotoEditor(page);
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.waitForTimeout(400);
  await shot(page, "after-1-empty", p);

  await page.locator("textarea").fill("Linen two-piece\nN25,000");
  const vp = page.viewportSize()!;
  // Simulate the keyboard taking the bottom 300px.
  await page.setViewportSize({ width: vp.width, height: vp.height - 300 });
  await page.waitForTimeout(400);
  await shot(page, "after-2-keyboard", p);
  await expect(page.locator("textarea")).toBeInViewport();
  await page.setViewportSize(vp);
  await page.waitForTimeout(300);

  await page.getByRole("tab", { name: "Font" }).click();
  await page.waitForTimeout(300);
  await shot(page, "after-3-font", p);
  await page.getByRole("button", { name: "Elegance" }).click();

  await page.getByRole("tab", { name: "Colour" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Yellow" }).click();
  await shot(page, "after-4-colour", p);

  await page.getByRole("tab", { name: "Style" }).click();
  await page.waitForTimeout(300);
  await shot(page, "after-5-style", p);

  // Cancel with work takes two taps.
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Tap again to discard" })).toBeVisible();
  await shot(page, "after-6-cancel-armed", p);

  await page.getByRole("button", { name: "Done" }).click();
  await page.waitForTimeout(400);
  await shot(page, "after-7-placed", p);

  const caption = page.getByText("Linen two-piece");
  const box = (await caption.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(400);
  await expect(page.getByRole("button", { name: "Delete this text" })).toBeVisible();
  await shot(page, "after-8-editing", p);

  // Back gesture places the caption and closes the panel.
  await page.locator("textarea").fill("Linen set");
  await page.goBack();
  await page.waitForTimeout(500);
  await expect(page.locator("textarea")).toHaveCount(0);
  await expect(page.getByText("Linen set")).toBeVisible();
  await expect(page).toHaveURL(/photo-editor/);
});

test.skip("before", async ({ page }, info) => {
  const p = info.project.name;
  await openPhotoEditor(page);
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.waitForTimeout(400);
  await shot(page, "before-1-empty", p);

  await page.locator("textarea").fill("Linen two-piece\nN25,000");
  await shot(page, "before-2-typed", p);

  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.width, height: vp.height - 300 });
  await page.waitForTimeout(300);
  await shot(page, "before-3-keyboard", p);

  await page.getByRole("button", { name: "Toggle color picker" }).click();
  await shot(page, "before-4-colours", p);
  await page.setViewportSize(vp);
  await page.waitForTimeout(300);
  await shot(page, "before-5-colours-full", p);

  await page.getByRole("button", { name: "Done, place text" }).click();
  await page.waitForTimeout(300);
  await shot(page, "before-6-placed", p);

  const caption = page.getByText("Linen two-piece");
  const box = (await caption.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(400);
  await shot(page, "before-7-editing", p);
});

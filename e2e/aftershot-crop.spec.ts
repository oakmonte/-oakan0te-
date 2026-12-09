import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

// Screenshot pass over the photo editor's Crop tool (the same CropPanel the
// after-shot editor uses). Gated like studio.spec.ts: needs STUDIO_MEDIA.

const media = process.env.STUDIO_MEDIA;
test.skip(!media, "STUDIO_MEDIA not set");
test.use({ baseURL: process.env.STUDIO_URL ?? "http://localhost:8080" });
test.setTimeout(90_000);

const file = (name: string) => path.join(media ?? "", name);

async function shot(page: Page, name: string, project: string) {
  await page.screenshot({ path: `e2e/screens/aftershot-crop/${project}-${name}.png` });
}

async function openPhotoEditor(page: Page, photo: string) {
  await page.goto("/create/photo-editor");
  await page.waitForLoadState("networkidle");
  for (let attempt = 1; ; attempt++) {
    await page.getByRole("button", { name: "Add photos to begin" }).click();
    const chooser = page.waitForEvent("filechooser", { timeout: 8_000 });
    await page.getByRole("button", { name: "Upload from Device" }).click();
    try {
      await (await chooser).setFiles(file(photo));
      break;
    } catch (err) {
      if (attempt === 3) throw err;
    }
  }
  await expect(page.getByRole("button", { name: "Crop", exact: true })).toBeEnabled({
    timeout: 20_000,
  });
}

async function dragCorner(page: Page, corner: string, dx: number, dy: number) {
  const box = (await page.locator(`[aria-label="Crop ${corner} corner"]`).boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  return async () => {
    await page.mouse.up();
  };
}

for (const photo of ["photo.jpg", "clip.jpg"]) {
  const tag = photo.replace(".jpg", "");
  test(`crop ${tag}`, async ({ page }, info) => {
    const p = info.project.name;
    await openPhotoEditor(page, photo);
    await page.getByRole("button", { name: "Crop", exact: true }).click();
    await page.waitForTimeout(400);
    await shot(page, `after-${tag}-1-open`, p);

    const reset = page.getByRole("button", { name: "Reset" });
    await expect(reset).toBeDisabled();

    for (const label of ["Square", "Portrait", "Story", "Wide", "Free"]) {
      await page.getByRole("radio", { name: new RegExp(`^${label}`) }).click();
      await page.waitForTimeout(250);
      if (label !== "Free") await expect(reset).toBeEnabled();
      if (label === "Square" || label === "Story")
        await shot(page, `after-${tag}-2-shape-${label}`, p);
    }

    // Mid-drag shot shows the thirds grid; it hides again on release.
    const release = await dragCorner(page, "se", -80, -60);
    await shot(page, `after-${tag}-3-dragging`, p);
    await release();
    await page.waitForTimeout(200);
    await shot(page, `after-${tag}-4-dragged`, p);
    await expect(reset).toBeEnabled();

    // Cancel with a change asks first, and a single tap doesn't close.
    await page.getByRole("button", { name: "Cancel crop" }).click();
    await expect(page.getByRole("button", { name: "Tap again to discard crop" })).toBeVisible();
    await shot(page, `after-${tag}-5-cancel-armed`, p);

    await reset.click();
    await page.waitForTimeout(200);
    await expect(reset).toBeDisabled();

    // Crop, apply, reopen: Reset now brings back the whole picture.
    const release2 = await dragCorner(page, "nw", 60, 50);
    await release2();
    await page.getByRole("button", { name: "Done" }).click();
    await page.waitForTimeout(300);
    await shot(page, `after-${tag}-6-applied`, p);
    await page.getByRole("button", { name: "Crop", exact: true }).click();
    await page.waitForTimeout(300);
    await expect(reset).toBeEnabled();

    // Back gesture closes the tool without leaving the editor.
    await page.goBack();
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/photo-editor/);
    await expect(page.getByRole("button", { name: "Cancel crop" })).toHaveCount(0);
  });
}

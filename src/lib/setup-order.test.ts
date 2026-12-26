import { expect, test } from "bun:test";
import {
  inSetupOrder,
  SETUP_ORDER,
  setupProgress,
  setupStage,
  type SetupStepKey,
} from "./setup-order";

const step = (key: SetupStepKey, done = false) => ({ key, done });
const all = (...done: SetupStepKey[]) =>
  SETUP_ORDER.map((key) => step(key, done.includes(key))).reverse();
const shown = (steps: ReturnType<typeof all>) => setupStage(steps).map((s) => s.key);

test("the checklist preserves the original seller setup order", () => {
  expect(inSetupOrder(all()).map((s) => s.key)).toEqual([
    "payout",
    "locations",
    "webapp",
    "products",
    "posts",
    "theme",
  ]);
});

test("a new seller sees two steps, not six", () => {
  expect(shown(all())).toEqual(["payout", "locations"]);
  expect(setupProgress(setupStage(all()))).toEqual({ done: 0, total: 2, percent: 0 });
});

test("the next group appears only once this one is done", () => {
  expect(shown(all("payout"))).toEqual(["payout", "locations"]);
  expect(shown(all("payout", "locations"))).toEqual(["webapp", "products"]);
  expect(shown(all("payout", "locations", "webapp", "products"))).toEqual(["posts", "theme"]);
});

test("work completed ahead of schedule does not hide an earlier unfinished pair", () => {
  expect(shown(all("webapp", "products", "posts"))).toEqual(["payout", "locations"]);
  expect(shown(all("payout", "locations", "products"))).toEqual(["webapp", "products"]);
});

test("desktop omits app installation and keeps the remaining steps in order", () => {
  const desktop = all("payout", "locations").filter((s) => s.key !== "webapp");
  expect(shown(desktop)).toEqual(["products", "posts"]);
  expect(shown(desktop.map((s) => ({ ...s, done: s.key !== "theme" })))).toEqual(["theme"]);
});

test("desktop with the feed off still shows pairs of applicable steps", () => {
  const without = (steps: ReturnType<typeof all>) =>
    steps.filter((s) => s.key !== "webapp" && s.key !== "posts");
  expect(shown(without(all("payout", "locations")))).toEqual(["products", "theme"]);
  expect(shown(without(all(...SETUP_ORDER)))).toEqual(["products", "theme"]);
});

test("progress", () => {
  expect(setupProgress([step("products", true), step("theme")]).percent).toBe(50);
  expect(setupProgress([]).percent).toBe(0);
});

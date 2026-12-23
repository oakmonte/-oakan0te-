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
const shown = (steps: ReturnType<typeof all>) => setupStage(steps).steps.map((s) => s.key);

test("the first product leads, and the app comes right before posting", () => {
  const steps = inSetupOrder(all());
  expect(steps).toEqual(SETUP_ORDER.map((key) => step(key)));
  expect(steps[0]).toEqual(step("products"));
  expect(steps.slice(-2)).toEqual([step("webapp"), step("posts")]);
});

test("a new seller sees two steps, not six", () => {
  expect(shown(all())).toEqual(["products", "theme"]);
  expect(setupProgress(setupStage(all()).steps)).toEqual({ done: 0, total: 2, percent: 0 });
});

test("the next group appears only once this one is done", () => {
  expect(shown(all("products"))).toEqual(["products", "theme"]);
  expect(shown(all("products", "theme"))).toEqual(["payout", "locations"]);
  expect(shown(all("products", "theme", "payout", "locations"))).toEqual(["webapp", "posts"]);
});

test("a seller with a bank account but no products is asked for one first", () => {
  expect(shown(all("payout", "locations"))).toEqual(["products", "theme"]);
});

test("on a laptop with the feed off there is no last group", () => {
  const without = (steps: ReturnType<typeof all>) =>
    steps.filter((s) => s.key !== "webapp" && s.key !== "posts");
  expect(shown(without(all("products", "theme", "payout")))).toEqual(["payout", "locations"]);
  expect(shown(without(all(...SETUP_ORDER)))).toEqual(["payout", "locations"]);
});

test("progress", () => {
  expect(setupProgress([step("products", true), step("theme")]).percent).toBe(50);
  expect(setupProgress([]).percent).toBe(0);
});

import { expect, test } from "bun:test";
import { inSetupOrder, SETUP_ORDER, setupProgress, type SetupStepKey } from "./setup-order";

const step = (key: SetupStepKey, done = false) => ({ key, done });

test("the first product leads, and the app comes right before posting", () => {
  const steps = inSetupOrder([
    step("payout"),
    step("locations"),
    step("webapp"),
    step("products"),
    step("posts"),
    step("theme"),
  ]);
  expect(steps).toEqual(SETUP_ORDER.map((key) => step(key)));
  expect(steps[0]).toEqual(step("products"));
  expect(steps.slice(-2)).toEqual([step("webapp"), step("posts")]);
});

test("a seller with a bank account but no products is sent to add one", () => {
  const p = setupProgress(
    inSetupOrder([step("payout", true), step("locations", true), step("products")]),
  );
  expect(p.next).toEqual(step("products"));
  expect([p.done, p.total, p.percent]).toEqual([2, 3, 67]);
});

test("nothing is next once every step is done", () => {
  expect(setupProgress([step("products", true)])).toMatchObject({ next: null, percent: 100 });
  expect(setupProgress([]).percent).toBe(0);
});

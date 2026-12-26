/** The original setup order. Grouping the cards only changes which are visible. */
export const SETUP_ORDER = ["payout", "locations", "webapp", "products", "posts", "theme"] as const;

export type SetupStepKey = (typeof SETUP_ORDER)[number];

export function inSetupOrder<T extends { key: SetupStepKey }>(steps: T[]): T[] {
  return SETUP_ORDER.flatMap((wanted) => steps.filter(({ key }) => key === wanted));
}

const STEPS_PER_STAGE = 2;

/** Pair the applicable steps in order and show the pair with the first unfinished step.
 *  Keep the final pair visible when every step is complete. */
export function setupStage<T extends { key: SetupStepKey; done: boolean }>(all: T[]) {
  const steps = inSetupOrder(all);
  const firstIncomplete = steps.findIndex((step) => !step.done);
  const activeStep = firstIncomplete === -1 ? Math.max(0, steps.length - 1) : firstIncomplete;
  const start = activeStep - (activeStep % STEPS_PER_STAGE);
  return steps.slice(start, start + STEPS_PER_STAGE);
}

/** How far along a seller is. */
export function setupProgress(steps: { done: boolean }[]) {
  const done = steps.filter((s) => s.done).length;
  return {
    done,
    total: steps.length,
    percent: steps.length ? Math.round((done / steps.length) * 100) : 0,
  };
}

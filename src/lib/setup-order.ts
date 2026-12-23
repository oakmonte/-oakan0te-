/** The setup checklist's order. The first product leads: of the stores that
 *  stopped partway (Dec 2026), most had been asked for a bank account first,
 *  gave it or didn't, and left without ever listing anything. A seller who has
 *  seen their own piece in their own shop has a reason to do the rest.
 *
 *  "webapp" sits right before "posts" because that's the step it helps: the
 *  installed app keeps its camera permission. The bank step stays before it,
 *  since its passkey offer is what signs a seller in to the installed app
 *  (store.finance.tsx). */
export const SETUP_ORDER = ["products", "theme", "payout", "locations", "webapp", "posts"] as const;

export type SetupStepKey = (typeof SETUP_ORDER)[number];

export function inSetupOrder<T extends { key: SetupStepKey }>(steps: T[]): T[] {
  return SETUP_ORDER.flatMap((wanted) => steps.filter(({ key }) => key === wanted));
}

/** The steps a seller sees at one time (Diadem, 2026-12-23): six at once put
 *  new sellers off, so each group stays hidden until the one before it is done,
 *  and only its own steps are counted -- "0 of 2", not "0 of 6". */
const STAGES: { has: readonly SetupStepKey[]; title: string; intro: string }[] = [
  {
    has: ["products", "theme"],
    title: "Let's open your store",
    intro: "Add something to sell, then choose how it looks.",
  },
  {
    has: ["payout", "locations"],
    title: "Now get ready for orders",
    intro: "Where your money goes, and where couriers collect from.",
  },
  {
    has: ["webapp", "posts"],
    title: "Last bit: bring shoppers in",
    intro: "Your videos are how people find your pieces.",
  },
];

/** The first group with something left to do (the last one when nothing is),
 *  its steps in order. A group with no steps for this seller is passed over. */
export function setupStage<T extends { key: SetupStepKey; done: boolean }>(all: T[]) {
  const stages = STAGES.map(({ has, title, intro }) => ({
    title,
    intro,
    steps: inSetupOrder(all.filter((s) => has.includes(s.key))),
  })).filter((s) => s.steps.length > 0);
  return stages.find((s) => s.steps.some((step) => !step.done)) ?? stages[stages.length - 1];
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

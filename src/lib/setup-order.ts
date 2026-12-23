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

/** How far along a seller is, and the step to put in front of them next. */
export function setupProgress<T extends { done: boolean }>(steps: T[]) {
  const done = steps.filter((s) => s.done).length;
  return {
    done,
    total: steps.length,
    percent: steps.length ? Math.round((done / steps.length) * 100) : 0,
    next: steps.find((s) => !s.done) ?? null,
  };
}

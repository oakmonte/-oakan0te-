// Reminders for sellers who opened a store and stopped partway: one the day
// after, one on day 4, and never again. The store's own page asks for the rest
// (setup-order.ts); this only brings them back to it. Pure, so the rules are
// testable; the sending is setup-reminders.server.ts.

export const REMIND_DAYS = [1, 4] as const;

const DAY = 24 * 60 * 60 * 1000;

/** The reminder due today, if any. The cron runs once a day, so each day
 *  matches exactly one run, with nothing to write down. Stores from before
 *  this shipped are past both days and hear nothing. */
export function setupReminderDue(createdAt: string, now: Date): number | null {
  const days = Math.floor((now.getTime() - new Date(createdAt).getTime()) / DAY);
  return (REMIND_DAYS as readonly number[]).includes(days) ? days : null;
}

/** The words, naming the first thing left. Bank account and pickup address
 *  aren't named: a seller may have chosen to leave those for later, which only
 *  their phone remembers (markPayoutSkipped). */
export function setupReminder(
  store: { name: string; hasProduct: boolean; hasTheme: boolean },
  day: number,
): { title: string; body: string; button: string } {
  const last = day >= REMIND_DAYS[REMIND_DAYS.length - 1];
  const words = !store.hasProduct
    ? {
        title: `Add the first product to ${store.name}`,
        body: "Your store is open but empty. Add one product with a photo and a price, and you'll have a link to send to customers. You can also bring in products you already have somewhere else.",
        button: "Add a product",
      }
    : !store.hasTheme
      ? {
          title: `Choose how ${store.name} looks`,
          body: "Your first product is in. Pick a look for your store and it's ready to share.",
          button: "Choose a look",
        }
      : {
          title: `${store.name} is nearly ready`,
          body: "There are only a few steps left. Open your store to see them.",
          button: "Finish your store",
        };
  return last ? { ...words, body: `${words.body} We won't remind you again.` } : words;
}

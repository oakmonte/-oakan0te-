import { expect, test } from "bun:test";
import { setupReminder, setupReminderDue } from "./setup-reminders";

const HOUR = 60 * 60 * 1000;

test("a daily run reminds each store twice, whatever hour it opened", () => {
  const opened = Date.parse("2026-12-25T17:40:00Z");
  for (const offset of [0, 5, 12, 23]) {
    const days: number[] = [];
    for (let run = 0; run < 30; run++) {
      const now = new Date(opened + (offset + run * 24) * HOUR);
      const due = setupReminderDue(new Date(opened).toISOString(), now);
      if (due !== null) days.push(due);
    }
    expect(days).toEqual([1, 4]);
  }
});

test("it names the first thing left, and says when it's the last time", () => {
  const store = { name: "Kemi Wears", hasProduct: false, hasTheme: false };
  expect(setupReminder(store, 1).title).toBe("Add the first product to Kemi Wears");
  expect(setupReminder({ ...store, hasProduct: true }, 1).title).toBe(
    "Choose how Kemi Wears looks",
  );
  expect(setupReminder({ ...store, hasProduct: true, hasTheme: true }, 1).title).toBe(
    "Kemi Wears is nearly ready",
  );
  expect(setupReminder(store, 1).body).not.toContain("won't remind");
  expect(setupReminder(store, 4).body).toContain("We won't remind you again.");
});

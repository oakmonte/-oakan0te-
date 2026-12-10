import { describe, expect, test } from "bun:test";
import {
  CODE_LENGTH,
  courierInstructions,
  formatCode,
  heldPayoutDue,
  isCode,
  newCode,
  newRiderKey,
  readCodeInput,
  reportDeadline,
  riderPage,
  sameCode,
} from "./delivery-code";

describe("newCode", () => {
  test("is always six digits, leading zeros kept", () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(/^[0-9]{6}$/);
    expect(CODE_LENGTH).toBe(6);
  });

  test("rarely repeats", () => {
    // A million possibilities: 200 draws collide about 2% of the time, so
    // allow one (the database refuses a live repeat and draws again).
    const seen = new Set(Array.from({ length: 200 }, () => newCode()));
    expect(seen.size).toBeGreaterThanOrEqual(199);
  });

  test("every digit turns up in every place", () => {
    const codes = Array.from({ length: 2000 }, () => newCode());
    for (let place = 0; place < CODE_LENGTH; place++) {
      const digits = new Set(codes.map((c) => c[place]));
      expect(digits.size).toBe(10);
    }
  });
});

describe("newRiderKey", () => {
  test("is 22 url-safe characters", () => {
    expect(newRiderKey()).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});

describe("isCode", () => {
  test("takes only six digits", () => {
    expect(isCode("042917")).toBe(true);
    expect(isCode("04291")).toBe(false);
    expect(isCode("0429175")).toBe(false);
    expect(isCode("042 917")).toBe(false);
    expect(isCode(42917)).toBe(false);
  });
});

describe("readCodeInput", () => {
  test("keeps only the digits a rider typed", () => {
    expect(readCodeInput("042 917")).toBe("042917");
    expect(readCodeInput("042-917")).toBe("042917");
    expect(readCodeInput(42917)).toBe("");
    expect(readCodeInput(undefined)).toBe("");
  });
});

describe("sameCode", () => {
  test("matches only the exact code", () => {
    expect(sameCode("042917", "042917")).toBe(true);
    expect(sameCode("042917", "042918")).toBe(false);
    expect(sameCode("042917", "42917")).toBe(false);
    expect(sameCode("", "")).toBe(true);
  });
});

test("formatCode splits it for reading out", () => {
  expect(formatCode("042917")).toBe("042 917");
  expect(formatCode("04291")).toBe("04291");
});

describe("the report window", () => {
  const deliveredAt = "2026-12-08T10:00:00.000Z";

  test("closes 48 hours after delivery", () => {
    expect(reportDeadline(deliveredAt)).toBe("2026-12-10T10:00:00.000Z");
  });

  test("a held payout is due once it closes, and never while disputed", () => {
    const before = new Date("2026-12-10T09:59:00.000Z");
    const after = new Date("2026-12-10T10:00:00.000Z");
    expect(heldPayoutDue({ deliveredAt, disputed: false }, before)).toBe(false);
    expect(heldPayoutDue({ deliveredAt, disputed: false }, after)).toBe(true);
    expect(heldPayoutDue({ deliveredAt, disputed: true }, new Date("2027-01-01"))).toBe(false);
  });
});

describe("rider page and courier note", () => {
  test("the page is on the caller's host", () => {
    expect(riderPage("https://oakmonte.store")).toBe("https://oakmonte.store/rider");
    expect(riderPage("https://reazy.oakmonte.store/")).toBe("https://reazy.oakmonte.store/rider");
  });

  test("the note names the page, never a code or PIN, and stays short", () => {
    const page = riderPage("https://oakmonte.store");
    const note = courierInstructions(page);
    expect(note).toContain("oakmonte.store/rider");
    expect(note).not.toMatch(/\d{4,}/);
    expect(note.length).toBeLessThan(200);
  });
});

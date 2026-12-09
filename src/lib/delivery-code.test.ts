import { describe, expect, test } from "bun:test";
import {
  courierInstructions,
  formatDeliveryCode,
  heldPayoutDue,
  isDeliveryCode,
  isPickupCode,
  isRiderKey,
  newDeliveryCode,
  newPickupCode,
  newRiderKey,
  readCodeInput,
  reportDeadline,
  riderLink,
  sameCode,
  readOrderNumber,
} from "./delivery-code";

describe("newDeliveryCode", () => {
  test("is always six digits, leading zeros kept", () => {
    for (let i = 0; i < 2000; i++) expect(isDeliveryCode(newDeliveryCode())).toBe(true);
  });

  test("spreads across the range", () => {
    const seen = new Set(Array.from({ length: 500 }, () => newDeliveryCode()));
    // 500 draws from a million: a repeat or two is possible, dozens isn't.
    expect(seen.size).toBeGreaterThan(490);
  });
});

describe("newPickupCode", () => {
  test("is always four digits, leading zeros kept", () => {
    for (let i = 0; i < 2000; i++) expect(isPickupCode(newPickupCode())).toBe(true);
  });

  test("can't be mistaken for a delivery code", () => {
    expect(isDeliveryCode(newPickupCode())).toBe(false);
    expect(isPickupCode(newDeliveryCode())).toBe(false);
  });
});

describe("newRiderKey", () => {
  test("is 22 url-safe characters", () => {
    for (let i = 0; i < 500; i++) expect(isRiderKey(newRiderKey())).toBe(true);
  });

  test("is random, not tied to anything", () => {
    expect(newRiderKey()).not.toBe(newRiderKey());
  });
});

describe("isDeliveryCode / isRiderKey", () => {
  test("refuse anything else", () => {
    for (const bad of ["", "12345", "1234567", "12345a", " 123456", null, 123456]) {
      expect(isDeliveryCode(bad)).toBe(false);
    }
    for (const bad of ["", "short", "a".repeat(23), "a".repeat(21) + "/", null]) {
      expect(isRiderKey(bad)).toBe(false);
    }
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

test("formatDeliveryCode splits it for reading out", () => {
  expect(formatDeliveryCode("042917")).toBe("042 917");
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

describe("rider link and courier note", () => {
  test("the link is on the caller's host", () => {
    expect(riderLink("https://oakmonte.store", "k".repeat(22))).toBe(
      `https://oakmonte.store/rider/${"k".repeat(22)}`,
    );
    expect(riderLink("https://reazy.oakmonte.store/", "k".repeat(22))).toBe(
      `https://reazy.oakmonte.store/rider/${"k".repeat(22)}`,
    );
  });

  test("the note carries the link, never a code or PIN, and stays short", () => {
    // A fixed key: a random one could hold a run of digits by chance.
    const link = riderLink("https://oakmonte.store", "k".repeat(22));
    const note = courierInstructions(link);
    expect(note).toContain(link.replace("https://", ""));
    expect(note).not.toMatch(/\b\d{4}\b|\b\d{6}\b/);
    expect(note.length).toBeLessThan(200);
  });
});

describe("order number typed on /rider", () => {
  test("takes it with or without # and spaces, any case", () => {
    expect(readOrderNumber("#6A4F81D5")).toBe("6A4F81D5");
    expect(readOrderNumber("6a4f 81d5")).toBe("6A4F81D5");
    expect(readOrderNumber(" 6a4f-81d5 ")).toBe("6A4F81D5");
  });
  test("refuses anything that can't be one", () => {
    expect(readOrderNumber("6A4F81D")).toBe(null);
    expect(readOrderNumber("6A4F81D5X")).toBe(null);
    expect(readOrderNumber("GHIJKLMN")).toBe(null);
    expect(readOrderNumber(42)).toBe(null);
  });
});

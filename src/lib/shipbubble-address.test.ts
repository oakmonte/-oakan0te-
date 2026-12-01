import { describe, expect, test } from "bun:test";
import { addressAttempts, isAddressMiss, plainAddress } from "./shipbubble-address";

describe("plainAddress", () => {
  test("drops a leading place name and 'State'", () => {
    expect(plainAddress("Covenant University, KM 10 Idiroko Rd, Ota, Ogun State, Nigeria")).toBe(
      "KM 10 Idiroko Rd, Ota, Ogun, Nigeria",
    );
  });
  test("leaves a plain street address alone", () => {
    expect(plainAddress("6 Admiralty Way, Lekki, Lagos, Nigeria")).toBe(
      "6 Admiralty Way, Lekki, Lagos, Nigeria",
    );
  });
});

describe("addressAttempts", () => {
  test("each version with the pin, then without it", () => {
    const a = addressAttempts(
      "Covenant University, KM 10 Idiroko Rd, Chapel, Ota, Ogun State, Nigeria, 112104",
      "Covenant University, KM 10 Idiroko Rd, Ota, Ogun State, Nigeria",
      true,
    );
    expect(a.map((x) => [x.text, x.usePin])).toEqual([
      ["Covenant University, KM 10 Idiroko Rd, Chapel, Ota, Ogun State, Nigeria, 112104", true],
      ["Covenant University, KM 10 Idiroko Rd, Chapel, Ota, Ogun State, Nigeria, 112104", false],
      ["Covenant University, KM 10 Idiroko Rd, Ota, Ogun State, Nigeria", true],
      ["Covenant University, KM 10 Idiroko Rd, Ota, Ogun State, Nigeria", false],
      ["KM 10 Idiroko Rd, Ota, Ogun, Nigeria", true],
      ["KM 10 Idiroko Rd, Ota, Ogun, Nigeria", false],
    ]);
  });
  test("no repeats, and no pin step without a pin", () => {
    const a = addressAttempts("6 Admiralty Way, Lekki, Lagos, Nigeria", "", false);
    expect(a).toEqual([{ text: "6 Admiralty Way, Lekki, Lagos, Nigeria", usePin: false }]);
  });
});

test("isAddressMiss", () => {
  expect([400, 404, 422].every(isAddressMiss)).toBe(true);
  expect([401, 403, 429, 500].some(isAddressMiss)).toBe(false);
});

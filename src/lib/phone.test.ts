import { expect, test } from "bun:test";
import { dialCountries, isValidPhone, phoneCountryOf, phoneE164, phoneInput } from "./phone";

test("Nigerian numbers", () => {
  for (const ok of [
    "08031234567",
    "0803 123 4567",
    "+2348031234567",
    "+234 901 234 5678",
    "07012345678",
    // Without the 0: the +234 box is already beside the field.
    "8169919706",
    "816 991 9706",
    "2348169919706",
  ]) {
    expect(isValidPhone(ok, "NG")).toBe(true);
  }
  for (const bad of [
    "12122212121212151111111",
    "0803123456",
    "080312345678",
    "12345678901",
    "0000000000",
    "816991970",
    "81699197061",
    "",
  ]) {
    expect(isValidPhone(bad, "NG")).toBe(false);
  }
});

test("other countries use their own mobile rules", () => {
  expect(isValidPhone("+44 7911 123456", "GB")).toBe(true);
  expect(isValidPhone("07911 123456", "GB")).toBe(true);
  expect(isValidPhone("024 123 4567", "GH")).toBe(true);
  expect(isValidPhone("0712 345678", "KE")).toBe(true);
  expect(isValidPhone("(201) 555-0123", "US")).toBe(true);
  expect(isValidPhone("0911 123456", "GB")).toBe(false);
  expect(isValidPhone("07911 1234567", "GB")).toBe(false);
  expect(isValidPhone("12122212121212151111111", "GB")).toBe(false);
});

test("a +code wins over the picked country", () => {
  expect(isValidPhone("+44 7911 123456", "NG")).toBe(true);
  expect(isValidPhone("+234 803 123 4567", "GB")).toBe(true);
});

test("typing filter", () => {
  expect(phoneInput("+234 (803) 123-4567abc")).toBe("+234 (803) 123-4567");
  expect(phoneInput("1".repeat(40)).length).toBe(20);
});

test("checkout sends the number in international form, judged by its own country", () => {
  expect(phoneE164("0803 123 4567")).toBe("+2348031234567");
  expect(phoneE164("07911 123456", "GB")).toBe("+447911123456");
  expect(phoneE164("024 412 3456", "GH")).toBe("+233244123456");
  // Its own +code wins over the picked country.
  expect(phoneE164("+44 7911 123456", "NG")).toBe("+447911123456");
  // With or without the 0, the same number.
  expect(phoneE164("8169919706")).toBe("+2348169919706");
  expect(phoneE164("08169919706")).toBe("+2348169919706");
  // A digit too many is still wrong.
  expect(phoneE164("081699197068")).toBeNull();
});

test("a +code shows its country, the picked one when they share it", () => {
  expect(phoneCountryOf("+233244123456", "NG")).toBe("GH");
  expect(phoneCountryOf("+447911123456", "GB")).toBe("GB");
  expect(phoneCountryOf("08031234567", "NG")).toBeNull();
});

test("every country can be picked", () => {
  const list = dialCountries();
  expect(list.length).toBeGreaterThan(200);
  expect(list.find((c) => c.code === "US")?.dial).toBe("1");
});

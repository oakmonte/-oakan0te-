import { expect, test } from "bun:test";
import { isValidPhone, phoneInput } from "./phone";

test("Nigerian numbers", () => {
  for (const ok of [
    "08031234567",
    "0803 123 4567",
    "+2348031234567",
    "+234 901 234 5678",
    "07012345678",
  ]) {
    expect(isValidPhone(ok, "NG")).toBe(true);
  }
  for (const bad of [
    "12122212121212151111111",
    "0803123456",
    "080312345678",
    "12345678901",
    "0000000000",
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

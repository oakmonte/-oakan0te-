import { describe, expect, test } from "bun:test";
import { findContactDetails } from "./contact-filter";

describe("blocks contact details", () => {
  const cases: [string, string][] = [
    ["call me 08031234567", "phone"],
    ["0803 123 4567", "phone"],
    ["0803-123-4567", "phone"],
    ["+234 803 123 4567", "phone"],
    ["+44 7911 123456", "phone"],
    ["+65 9123 4567", "phone"],
    ["ghana line 024 123 4567", "phone"],
    ["(201) 555-0123", "phone"],
    ["o8o3 l23 4567", "phone"],
    ["zero eight zero three one two three four five six seven", "phone"],
    ["pay to 0123456789 gtbank", "phone"],
    ["ada@gmail.com", "email"],
    ["ada (at) yahoo dot com", "email"],
    ["send it to my gmail", "email"],
    ["wa.me/2348031234567", "phone"],
    ["https://instagram.com/adastore", "link"],
    ["check linktr.ee/ada", "link"],
    ["my ig is @ada.styles", "handle"],
    ["let's talk on whatsapp", "app"],
    ["dm me on insta", "app"],
    ["what's my number again", "app"],
  ];
  for (const [text, kind] of cases) {
    // Which kind it's caught as doesn't matter, only that it's caught.
    test(`${text} (${kind})`, () => expect(findContactDetails(text)).not.toBeNull());
  }
});

describe("lets ordinary messages through", () => {
  for (const text of [
    "Is this still available?",
    "How much for 2? ₦1,250,000 is too much",
    "Size 42 please, I'm 6ft 2",
    "Can you deliver by 12/12/2026?",
    "Order 4 pieces at 9:30",
    "Here's my store: https://oakmonte.store/shop/ada",
    "oakmonte.store/shop/ada",
    "I love the colour",
    "One or two? I'll take one",
  ]) {
    test(text, () => expect(findContactDetails(text)).toBeNull());
  }
});

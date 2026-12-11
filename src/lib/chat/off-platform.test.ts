import { describe, expect, test } from "bun:test";
import { findOffPlatformNudge } from "./off-platform";

const flags = (kind: string, texts: string[]) =>
  test.each(texts)(`${kind}: %s`, (t) => expect(findOffPlatformNudge(t)).toBe(kind as never));

describe("off-platform nudges", () => {
  flags("pay_outside", [
    "Just pay me directly",
    "You can pay me direct, it's faster",
    "Send the money to my account",
    "transfer am to my opay",
    "Abeg send it into my Kuda",
    "pay into moniepoint",
    "Transfer it directly to me",
    "Send me your account number",
    "what's your acct no",
    "my opay number is in my bio",
    "Buy outside the app and I'll give you a better price",
    "Let's bypass the platform",
    "so we can avoid the fees",
    "no charges if we do it this way",
    "It's cheaper if you pay outside",
    "I'll give you a discount if you transfer to me",
  ]);

  flags("contact_ask", [
    "Send me your number",
    "What's your number?",
    "wetin be your number",
    "drop your digits",
    "Your number abeg",
    "send your email",
  ]);

  flags("move_off", [
    "Check my bio",
    "link in my bio",
    "Let's talk about it privately",
    "we can continue this elsewhere",
    "Make we settle am outside",
  ]);

  test.each([
    "Is this available in size 12?",
    "I paid by transfer at checkout",
    "I paid with my GTBank card",
    "Has my transfer gone through?",
    "Pay at checkout and it ships tomorrow",
    "I'm outside, please come down",
    "The delivery fee is ₦2,500",
    "Can you do ₦15,000?",
    "Thank you! Order received",
    "What's your return policy?",
    "Is your shop open on Sunday?",
    "I'll check my account and get back to you",
    "Send me more pictures of the blue one",
    "Do you have it in black?",
    "",
  ])("no flag: %s", (t) => expect(findOffPlatformNudge(t)).toBeNull());
});

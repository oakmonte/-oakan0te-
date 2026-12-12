import { describe, expect, test } from "bun:test";
import { pickRebookCourier, type QuotedCourier } from "./rebook-courier";

const gig: QuotedCourier = { courierId: "gig", serviceCode: "gig-std", name: "GIG", price: 3500 };
const kwik: QuotedCourier = { courierId: "kwik", serviceCode: "kwik-1", name: "Kwik", price: 2800 };
const dhl: QuotedCourier = { courierId: "dhl", serviceCode: "dhl-x", name: "DHL", price: 9000 };
const original = { serviceCode: "gig-std", courierId: "gig" };

describe("pickRebookCourier", () => {
  test("the buyer's courier, when it's still offered within what they paid", () => {
    expect(pickRebookCourier([kwik, gig, dhl], original, 350_000)).toBe(gig);
  });
  test("exactly what was paid still fits", () => {
    expect(pickRebookCourier([gig], original, 350_000)).toBe(gig);
  });
  test("the buyer's courier went up: the cheapest that still fits", () => {
    const up = { ...gig, price: 4000 };
    expect(pickRebookCourier([dhl, up, kwik], original, 350_000)).toBe(kwik);
  });
  test("the buyer's courier is gone: the cheapest that fits", () => {
    expect(pickRebookCourier([dhl, kwik], original, 350_000)).toBe(kwik);
  });
  test("nothing within what was paid: none, never the wallet's money", () => {
    expect(pickRebookCourier([dhl, { ...gig, price: 3500.01 }], original, 350_000)).toBeNull();
    expect(pickRebookCourier([], original, 350_000)).toBeNull();
  });
  test("a courier with no real price is never picked", () => {
    const free = { ...kwik, price: 0 };
    const junk = { ...kwik, courierId: "x", price: Number.NaN };
    expect(pickRebookCourier([free, junk], original, 350_000)).toBeNull();
  });
  test("same service under another courier isn't the buyer's pick", () => {
    const other = { ...gig, courierId: "other", price: 3000 };
    expect(pickRebookCourier([other, { ...gig, price: 5000 }], original, 350_000)).toBe(other);
  });
  test("an order with no courier recorded just takes the cheapest that fits", () => {
    expect(pickRebookCourier([gig, kwik], { serviceCode: null, courierId: null }, 350_000)).toBe(
      kwik,
    );
  });
});

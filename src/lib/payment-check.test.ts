import { describe, expect, test } from "bun:test";
import { checkPayment } from "./payment-check";

const LIVE = "sk_live_abc";
const TEST = "sk_test_abc";

describe("checkPayment", () => {
  test("the exact amount in naira, live payment, live key: ok", () => {
    expect(
      checkPayment({ amountKobo: 1_550_000, currency: "NGN", domain: "live" }, 1_550_000, LIVE),
    ).toBe("ok");
  });
  test("test key settles test payments", () => {
    expect(checkPayment({ amountKobo: 500, currency: "NGN", domain: "test" }, 500, TEST)).toBe(
      "ok",
    );
  });
  test("a test-card payment never settles against the live key, nor the reverse", () => {
    expect(checkPayment({ amountKobo: 500, currency: "NGN", domain: "test" }, 500, LIVE)).toBe(
      "wrong_mode",
    );
    expect(checkPayment({ amountKobo: 500, currency: "NGN", domain: "live" }, 500, TEST)).toBe(
      "wrong_mode",
    );
    expect(checkPayment({ amountKobo: 500, currency: "NGN", domain: "LIVE" }, 500, LIVE)).toBe(
      "ok",
    );
  });
  test("no mode on the payload falls back to the amount alone", () => {
    expect(checkPayment({ amountKobo: 500, currency: "NGN" }, 500, LIVE)).toBe("ok");
    expect(checkPayment({ amountKobo: 500, currency: "NGN", domain: null }, 500, LIVE)).toBe("ok");
  });
  test("less, more or another currency is a mismatch", () => {
    expect(checkPayment({ amountKobo: 499, currency: "NGN", domain: "live" }, 500, LIVE)).toBe(
      "mismatch",
    );
    expect(checkPayment({ amountKobo: 501, currency: "NGN", domain: "live" }, 500, LIVE)).toBe(
      "mismatch",
    );
    expect(checkPayment({ amountKobo: 500, currency: "USD", domain: "live" }, 500, LIVE)).toBe(
      "mismatch",
    );
    expect(checkPayment({ amountKobo: 500, currency: "", domain: "live" }, 500, LIVE)).toBe(
      "mismatch",
    );
  });
  test("a fee passed to the buyer: what was asked for is what must match", () => {
    expect(
      checkPayment(
        { amountKobo: 102_600, requestedKobo: 100_000, currency: "NGN", domain: "live" },
        100_000,
        LIVE,
      ),
    ).toBe("ok");
    expect(
      checkPayment(
        { amountKobo: 102_600, requestedKobo: 90_000, currency: "NGN", domain: "live" },
        100_000,
        LIVE,
      ),
    ).toBe("mismatch");
  });
  test("a request that matches but less actually taken is a mismatch", () => {
    expect(
      checkPayment(
        { amountKobo: 99_000, requestedKobo: 100_000, currency: "NGN", domain: "live" },
        100_000,
        LIVE,
      ),
    ).toBe("mismatch");
  });
  test("a junk requested amount is ignored, not trusted", () => {
    expect(
      checkPayment(
        { amountKobo: 100_000, requestedKobo: Number.NaN, currency: "NGN" },
        100_000,
        LIVE,
      ),
    ).toBe("ok");
  });
});

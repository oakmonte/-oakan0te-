import { describe, expect, test } from "bun:test";
import {
  bookingClaim,
  isBookingClaim,
  isStaleClaim,
  isUnconfirmedBooking,
  labelOutcomeUnknown,
  unconfirmedBooking,
  visibleBooking,
} from "./booking-claim";

describe("booking claims", () => {
  const now = 1_800_000_000_000;
  test("a fresh claim reads as booked", () => {
    const c = bookingClaim(now);
    expect(isBookingClaim(c)).toBe(true);
    expect(isStaleClaim(c, now + 60_000)).toBe(false);
    expect(visibleBooking(c, now + 60_000)).toBe(c);
  });
  test("an old claim is stale and reads as not booked", () => {
    const c = bookingClaim(now);
    expect(isStaleClaim(c, now + 3 * 60_000)).toBe(true);
    expect(visibleBooking(c, now + 3 * 60_000)).toBeNull();
  });
  test("a real Shipbubble id is never a claim", () => {
    expect(isBookingClaim("SB-12345")).toBe(false);
    expect(isStaleClaim("SB-12345", now)).toBe(false);
    expect(visibleBooking("SB-12345", now)).toBe("SB-12345");
    expect(visibleBooking(null, now)).toBeNull();
  });
});

describe("unconfirmed bookings", () => {
  const now = 1_800_000_000_000;
  test("never go stale and always read as booked", () => {
    const u = unconfirmedBooking(now);
    expect(isUnconfirmedBooking(u)).toBe(true);
    expect(isBookingClaim(u)).toBe(false);
    expect(isStaleClaim(u, now + 365 * 86_400_000)).toBe(false);
    expect(visibleBooking(u, now + 365 * 86_400_000)).toBe(u);
  });
  test("keep the label's id when there is one", () => {
    expect(unconfirmedBooking("SB-9")).toBe("unconfirmed:SB-9");
  });
  test("a real id or a claim isn't unconfirmed", () => {
    expect(isUnconfirmedBooking("SB-1")).toBe(false);
    expect(isUnconfirmedBooking(bookingClaim(now))).toBe(false);
    expect(isUnconfirmedBooking(null)).toBe(false);
  });
});

describe("label outcome", () => {
  test("only a clear 4xx refusal means nothing was bought", () => {
    for (const s of [400, 401, 402, 404, 409, 422, 429, 499]) {
      expect(labelOutcomeUnknown(s)).toBe(false);
    }
  });
  test("a timeout, a dropped connection or a 5xx may have bought one", () => {
    expect(labelOutcomeUnknown(undefined)).toBe(true);
    for (const s of [500, 502, 503, 504, 200, 302]) expect(labelOutcomeUnknown(s)).toBe(true);
  });
});

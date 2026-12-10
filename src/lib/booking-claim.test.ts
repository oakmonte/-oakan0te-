import { describe, expect, test } from "bun:test";
import { bookingClaim, isBookingClaim, isStaleClaim, visibleBooking } from "./booking-claim";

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

import { describe, expect, test } from "bun:test";
import {
  buyerCanRequest,
  daysWaiting,
  nudgeDue,
  onStaffList,
  refundRequestedAt,
  waitingSince,
} from "./unsent-orders";

const paid = "2026-12-01T10:00:00.000Z";
const at = (days: number, hours = 0) =>
  new Date(new Date(paid).getTime() + (days * 24 + hours) * 3600_000);

describe("waitingSince", () => {
  test("starts at payment", () => {
    expect(waitingSince({ paidAt: paid, createdAt: "2026-11-30T00:00:00Z", events: [] })).toBe(
      paid,
    );
  });
  test("falls back to the order's creation", () => {
    expect(waitingSince({ paidAt: null, createdAt: paid, events: [] })).toBe(paid);
  });
  test("restarts on a courier cancel or a staff extension, whichever is latest", () => {
    const events = [
      { kind: "courier_cancelled", at: "2026-12-03T00:00:00.000Z" },
      { kind: "extended", at: "2026-12-06T00:00:00.000Z" },
      { kind: "shipped", at: "2026-12-07T00:00:00.000Z" },
    ];
    expect(waitingSince({ paidAt: paid, createdAt: paid, events })).toBe(
      "2026-12-06T00:00:00.000Z",
    );
  });
});

describe("reminders", () => {
  test("day 2 and day 4 only, once each", () => {
    expect(nudgeDue(paid, at(1, 23))).toBeNull();
    expect(nudgeDue(paid, at(2))).toBe(2);
    expect(nudgeDue(paid, at(2, 23))).toBe(2);
    expect(nudgeDue(paid, at(3))).toBeNull();
    expect(nudgeDue(paid, at(4, 5))).toBe(4);
    expect(nudgeDue(paid, at(5))).toBeNull();
  });
  test("never negative", () => {
    expect(daysWaiting(paid, new Date("2026-11-01T00:00:00Z"))).toBe(0);
  });
});

describe("staff list and buyer request", () => {
  test("staff see it from day 5, or as soon as the buyer asks", () => {
    expect(onStaffList(paid, false, at(4, 23))).toBe(false);
    expect(onStaffList(paid, false, at(5))).toBe(true);
    expect(onStaffList(paid, true, at(1))).toBe(true);
  });
  test("the buyer can ask from day 7, once", () => {
    expect(buyerCanRequest(paid, false, at(6, 23))).toBe(false);
    expect(buyerCanRequest(paid, false, at(7))).toBe(true);
    expect(buyerCanRequest(paid, true, at(9))).toBe(false);
  });
  test("a request from before an extension no longer counts", () => {
    const events = [{ kind: "refund_requested", at: "2026-12-08T00:00:00.000Z" }];
    expect(refundRequestedAt(events, paid)).toBe("2026-12-08T00:00:00.000Z");
    expect(refundRequestedAt(events, "2026-12-09T00:00:00.000Z")).toBeNull();
  });
});

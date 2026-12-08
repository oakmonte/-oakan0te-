import { describe, expect, test } from "bun:test";
import { isCollected, normalizeCourierStatus, readShipbubbleEvent } from "./shipbubble-event";

describe("readShipbubbleEvent", () => {
  test("the documented flat payload", () => {
    expect(
      readShipbubbleEvent({
        event: "shipment.status.changed",
        order_id: "SB-6BAD4363F17C",
        status: "completed",
        package_status: [{ status: "Pending", datetime: "2022-09-11T12:03:46.000Z" }],
      }),
    ).toEqual({
      event: "shipment.status.changed",
      orderId: "SB-6BAD4363F17C",
      status: "completed",
    });
  });

  test("the sandbox simulator's payload, which has no event name", () => {
    expect(readShipbubbleEvent({ order_id: "SB-244512FE8276", status: "picked_up" })).toEqual({
      event: "",
      orderId: "SB-244512FE8276",
      status: "picked_up",
    });
  });

  test("a payload wrapped in data still reads", () => {
    expect(
      readShipbubbleEvent({
        event: "shipment.status.changed",
        data: { order_id: "SB-1", status: "in_transit" },
      }),
    ).toEqual({ event: "shipment.status.changed", orderId: "SB-1", status: "in_transit" });
  });

  test("a status lagging behind its history takes the history's newest step", () => {
    const read = readShipbubbleEvent({
      order_id: "SB-2",
      status: "in_transit",
      package_status: [
        { status: "Pending", datetime: "2026-12-08 10:00:00" },
        { status: "Delivered", datetime: "2026-12-09 15:00:00" },
        { status: "Picked Up", datetime: "2026-12-08 12:00:00" },
      ],
    });
    expect(read.status).toBe("completed");
  });

  test("history never drags a status backwards", () => {
    const read = readShipbubbleEvent({
      order_id: "SB-3",
      status: "picked_up",
      package_status: [{ status: "Pending", datetime: "2026-12-08 10:00:00" }],
    });
    expect(read.status).toBe("picked_up");
  });

  test("a cancellation event cancels whatever the status says", () => {
    expect(
      readShipbubbleEvent({ event: "shipment.cancelled", order_id: "SB-4", status: "confirmed" })
        .status,
    ).toBe("cancelled");
    expect(readShipbubbleEvent({ order_id: "SB-4", status: "cancelled" }).status).toBe("cancelled");
  });

  test("events without a shipment, or junk, read as nothing to act on", () => {
    expect(readShipbubbleEvent({ event: "wallet.threshold.alert" })).toEqual({
      event: "wallet.threshold.alert",
      orderId: "",
      status: null,
    });
    expect(readShipbubbleEvent(null).orderId).toBe("");
    expect(readShipbubbleEvent({ order_id: "SB-5", status: "lost in space" }).status).toBeNull();
  });
});

test("status spellings", () => {
  expect(normalizeCourierStatus("Picked Up")).toBe("picked_up");
  expect(normalizeCourierStatus("in-transit")).toBe("in_transit");
  expect(normalizeCourierStatus("Canceled")).toBe("cancelled");
  expect(normalizeCourierStatus(4)).toBeNull();
  expect(normalizeCourierStatus("constructor")).toBeNull();
  expect(isCollected("in_transit")).toBe(true);
  expect(isCollected("confirmed")).toBe(false);
});

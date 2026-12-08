// Shipbubble's webhook body, read defensively. Its docs show the shipment's
// fields at the top level ({ event?, order_id, status, package_status, ... });
// the sandbox simulator's sample has no "event" at all. We used to read
// body.data.order_id, which matches neither, so a delivered shipment never
// released its payout. Both shapes are accepted here.
//
// The status is taken as the furthest along of `status` and the newest
// `package_status` entry: a shipment only moves forward, and one integration
// reports `status` lagging a step behind the history. Statuses are Shipbubble's
// six (docs, "Shipment status definitions"): pending, confirmed, picked_up,
// in_transit, completed (handed to the receiver), cancelled.

export type CourierStatus =
  | "pending"
  | "confirmed"
  | "picked_up"
  | "in_transit"
  | "completed"
  | "cancelled";

const RANK: Record<Exclude<CourierStatus, "cancelled">, number> = {
  pending: 0,
  confirmed: 1,
  picked_up: 2,
  in_transit: 3,
  completed: 4,
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** "Picked Up", "in-transit", "Delivered", "canceled" -> Shipbubble's codes. */
export function normalizeCourierStatus(raw: unknown): CourierStatus | null {
  if (typeof raw !== "string") return null;
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (s === "delivered") return "completed";
  if (s === "canceled") return "cancelled";
  if (s === "cancelled" || Object.hasOwn(RANK, s)) return s as CourierStatus;
  return null;
}

/** The newest package_status entry's status, by its datetime (or, without
 *  usable times, the last entry). */
function newestHistoryStatus(history: unknown): CourierStatus | null {
  if (!Array.isArray(history) || history.length === 0) return null;
  let newest: { status: unknown; time: number; index: number } | null = null;
  history.forEach((entry, index) => {
    if (!isObject(entry)) return;
    const time = Date.parse(String(entry.datetime ?? ""));
    const t = Number.isFinite(time) ? time : -Infinity;
    if (!newest || t > newest.time || (t === newest.time && index > newest.index)) {
      newest = { status: entry.status, time: t, index };
    }
  });
  return newest ? normalizeCourierStatus((newest as { status: unknown }).status) : null;
}

export type ShipbubbleEvent = {
  event: string;
  /** Shipbubble's shipment id (orders.shipbubble_order_id), "" if absent. */
  orderId: string;
  status: CourierStatus | null;
};

export function readShipbubbleEvent(body: unknown): ShipbubbleEvent {
  if (!isObject(body)) return { event: "", orderId: "", status: null };
  const shipment = isObject(body.data) ? body.data : body;
  const event = String(body.event ?? shipment.event ?? "");
  const orderId = String(shipment.order_id ?? "").trim();

  if (event === "shipment.cancelled") return { event, orderId, status: "cancelled" };
  const candidates = [
    normalizeCourierStatus(shipment.status),
    newestHistoryStatus(shipment.package_status),
  ].filter((s): s is CourierStatus => s !== null);
  if (candidates.includes("completed")) return { event, orderId, status: "completed" };
  if (candidates.includes("cancelled")) return { event, orderId, status: "cancelled" };
  let status: CourierStatus | null = null;
  for (const c of candidates) {
    if (c === "cancelled") continue;
    if (status === null || RANK[c] > RANK[status as keyof typeof RANK]) status = c;
  }
  return { event, orderId, status };
}

/** Collected from the seller (or further along, but not delivered yet). */
export function isCollected(status: CourierStatus | null): boolean {
  return status === "picked_up" || status === "in_transit";
}

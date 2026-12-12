// Who a buyer can call about a parcel on its way, from Shipbubble's shipment
// record (GET /shipping/labels/list/:id). `courier.rider_info` stays null until
// the courier assigns a rider, and its shape isn't documented, so read it
// loosely. `courier.phone` is the courier company's line; sandbox fills it
// with zeros, which isn't a number anyone can call.

export type CourierContact = {
  riderName: string | null;
  riderPhone: string | null;
  courierPhone: string | null;
};

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null;

/** A phone worth showing: enough digits, and not a placeholder of zeros. */
export function callablePhone(v: unknown): string | null {
  const raw = str(v);
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  // "+2340000000000": country code then all zeros.
  if (/^(234)?0+$/.test(digits) || /^0+$/.test(digits)) return null;
  return raw;
}

const pick = (o: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) {
    const v = str(o[k]);
    if (v) return v;
  }
  return null;
};

export function courierContactFrom(record: unknown): CourierContact | null {
  const shipment = Array.isArray(record) ? record[0] : record;
  if (!shipment || typeof shipment !== "object") return null;
  const courier = (shipment as Record<string, unknown>).courier;
  if (!courier || typeof courier !== "object") return null;
  const c = courier as Record<string, unknown>;

  let riderName: string | null = null;
  let riderPhone: string | null = null;
  const rider = c.rider_info;
  if (rider && typeof rider === "object") {
    const r = rider as Record<string, unknown>;
    const first = pick(r, ["first_name", "firstname"]);
    const last = pick(r, ["last_name", "lastname"]);
    riderName =
      pick(r, ["name", "full_name", "fullname", "rider_name"]) ??
      ([first, last].filter(Boolean).join(" ") || null);
    riderPhone = callablePhone(
      pick(r, ["phone", "phone_number", "phoneNumber", "mobile", "rider_phone", "contact"]),
    );
  }
  const courierPhone = callablePhone(c.phone);
  if (!riderPhone && !courierPhone) return null;
  return { riderName: riderPhone ? riderName : null, riderPhone, courierPhone };
}

import { addressAttempts, isAddressMiss } from "@/lib/shipbubble-address";
import { isValidPhone } from "@/lib/phone";
import { createFileRoute } from "@tanstack/react-router";
import { clientIp } from "@/lib/client-ip";
import { getRequestUser } from "@/lib/server-auth";
import { shipbubbleName } from "@/lib/shipping.server";
import { addressNames, signAddressPlace } from "@/lib/address-place.server";

// Validates a buyer's delivery address through Shipbubble and returns the
// address_code the rates call needs. It spends the project's
// Shipbubble key on the caller's behalf, and the vendor's error body is
// account state, so it is logged rather than echoed.
// Guests can check out, so this is open to anonymous callers. The cost is that
// anyone can spend Shipbubble calls through it; a small per-IP window keeps a
// loop from burning the quota. In-memory, so it is per-instance: a speed bump,
// not a guarantee.
const hits = new Map<string, number[]>();
function limited(ip: string) {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > 12;
}

const NO_STORE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export const Route = createFileRoute("/api/shipping/address")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const user = await getRequestUser(request);
        const ip = clientIp(request);
        if (limited(user?.id ?? ip)) return json({ error: "Too many tries. Wait a minute." }, 429);

        let body: Record<string, unknown>;
        try {
          body = (await request.json()) as Record<string, unknown>;
        } catch {
          return json({ error: "Bad request" }, 400);
        }
        const rawName = typeof body.name === "string" ? body.name.trim() : "";
        const name = shipbubbleName(rawName);
        if (rawName.split(/\s+/).filter(Boolean).length < 2) {
          return json({ error: "Enter your first and last name." }, 400);
        }
        const phone = typeof body.phone === "string" ? body.phone.trim() : "";
        const address = typeof body.address === "string" ? body.address.trim() : "";
        const lat = typeof body.lat === "number" && Number.isFinite(body.lat) ? body.lat : null;
        const lng = typeof body.lng === "number" && Number.isFinite(body.lng) ? body.lng : null;
        if (!name || !phone || address.length < 8 || address.length > 300) {
          return json({ error: "Add your name, phone number and full address." }, 400);
        }
        const countryCode = typeof body.countryCode === "string" ? body.countryCode : "NG";
        if (!isValidPhone(phone, countryCode)) {
          return json({ error: "That phone number doesn't look right." }, 400);
        }
        const typedEmail = typeof body.email === "string" ? body.email.trim() : "";
        // Email is optional for buyers; Shipbubble insists on one, so a blank
        // falls back to Oakmonte's orders inbox. A typed one must be valid.
        if (typedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typedEmail)) {
          return json({ error: "That email doesn't look right." }, 400);
        }
        const email = user?.email || typedEmail || "orders@oakmonte.store";

        // A wrong postal code or a long landmark tail ("off ... LCDA") makes
        // Shipbubble reject an address it would otherwise find, so when the full
        // text fails, try once more with street, city, state and country only.
        const loose = typeof body.looseAddress === "string" ? body.looseAddress.trim() : "";
        async function validate(text: string, usePin: boolean) {
          const r = await fetch("https://api.shipbubble.com/v1/shipping/address/validate", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${process.env.SHIPBUBBLE_API_KEY}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              name,
              email,
              phone,
              address: text,
              ...(usePin && lat !== null && lng !== null ? { latitude: lat, longitude: lng } : {}),
            }),
          });
          const pl = (await r.json().catch(() => null)) as {
            data?: Record<string, unknown>;
            message?: string;
          } | null;
          return { res: r, payload: pl };
        }
        // ...and simpler still after that: lib/shipbubble-address.ts.
        const attempts = addressAttempts(address, loose, lat !== null && lng !== null);
        let { res, payload } = await validate(attempts[0].text, attempts[0].usePin);
        for (const a of attempts.slice(1)) {
          if (res.ok && payload?.data) break;
          if (!isAddressMiss(res.status)) break;
          ({ res, payload } = await validate(a.text, a.usePin));
        }
        if (!res.ok || !payload?.data) {
          console.error("Shipbubble address validate failed:", res.status, payload);
          // 401/403/5xx are OUR problem (key, quota, outage), not the buyer's
          // address; blaming the address sends them rewriting a good one.
          if (!isAddressMiss(res.status)) {
            return json(
              { error: "Address checking is unavailable right now. Try again soon." },
              503,
            );
          }
          // Couriers can't find it, but the seller may be the one delivering,
          // and they can. Handed back as typed with no courier code (0):
          // pricing refuses it for anything a courier carries (fetchRates).
          // The state is the buyer's word here, so the order must carry it in
          // the address the seller reads (api.orders.ts).
          const typedState = typeof body.state === "string" ? body.state.trim().slice(0, 80) : "";
          const typedCountry =
            typeof body.country === "string" ? body.country.trim().slice(0, 80) : "";
          if (typedState && typedCountry && addressNames(address, typedState)) {
            return json({
              placeToken: await signAddressPlace(0, { state: typedState, country: typedCountry }),
              addressCode: 0,
              formattedAddress: address,
              lat,
              lng,
              postalCode: null,
            });
          }
          return json(
            { error: "We couldn't find that address. Add the street, area and city." },
            422,
          );
        }
        const d = payload.data;
        // Where Shipbubble placed it, falling back to what the buyer picked;
        // signed, so a seller's own delivery fee is priced from this and not
        // from whatever a later request claims (address-place.server.ts).
        const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 80) : "");
        // The state is Shipbubble's word only: what the buyer typed would let
        // them claim the seller's own state and its cheaper delivery fee
        // (unknown is priced state-to-state, deliveryZone). The country still
        // falls back -- an unknown one would refuse every seller who doesn't
        // ship abroad.
        const place = {
          state: text(d.state),
          country: text(d.country) || text(body.country),
        };
        const placeToken = await signAddressPlace(Number(d.address_code), place);
        return json({
          placeToken,
          addressCode: d.address_code,
          formattedAddress: d.formatted_address ?? address,
          lat: d.latitude ?? lat,
          lng: d.longitude ?? lng,
          postalCode: d.postal_code ?? null,
        });
      },
    },
  },
});

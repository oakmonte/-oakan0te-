import { createFileRoute } from "@tanstack/react-router";
import { isValidPhone } from "@/lib/phone";
import { agreedPriceFor, offersTable } from "@/lib/offers.server";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { getRequestUser } from "@/lib/server-auth";
import { fetchRates, ShippingError } from "@/lib/shipping.server";
import { verifyAddressPlace } from "@/lib/address-place.server";
import { initializeTransaction, orderReference, paystackConfigured } from "@/lib/paystack.server";
import { itemsTotalKobo, parseOrderLines, stockProblem, unitKobo } from "@/lib/order-lines";
import { SELF_DELIVERY_METHOD } from "@/lib/self-delivery";
import { courierInstructions, newRiderKey, riderLink } from "@/lib/delivery-code";
import { ensureDeliveryCode } from "@/lib/delivery-code.server";

// Creates an order and starts its Paystack payment. Open to guests: a guest is
// identified afterwards only by the guest_token in the link we hand back.
//
// Nothing money-shaped is taken from the browser. Item prices, weights and the
// delivery fee are all re-read / re-priced here; the client only says which
// products and how many (one product from Buy Now, or one store's lines from
// the bag), which validated address and which courier service it picked.
const NO_STORE = { "Cache-Control": "no-store, private", Vary: "Authorization" } as const;

const hits = new Map<string, number[]>();
function limited(key: string) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > 6;
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

const str = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Removes an order that never reached payment. Items, payments and events go
 *  with it (ON DELETE CASCADE); an offer tied to it is let go (SET NULL). */
async function discardOrder(orderId: string) {
  const { error } = await supabaseAdmin.from("orders").delete().eq("id", orderId);
  if (error) console.error("discard unpaid order failed", orderId, error);
}

/** Paystack's reason, said for a buyer. Key and account problems are ours to
 *  fix, so the buyer gets "try later", never the raw message. */
function paystackErrorMessage(message: string) {
  if (/email/i.test(message)) {
    return "The payment page didn't accept that email. Check it and try again.";
  }
  return "Payment couldn't start, and nothing was charged. Try again in a few minutes.";
}

export const Route = createFileRoute("/api/orders")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const user = await getRequestUser(request);
        const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
        if (limited(user?.id ?? ip)) return json({ error: "Too many tries. Wait a minute." }, 429);

        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body) return json({ error: "Bad request" }, 400);
        // Buying is open before the payment
        // key is in. Without it an order was still written and the buyer sent
        // to an order page with nothing to pay -- a dead order on both sides.
        // Refuse before anything is created, and say why.
        if (!paystackConfigured()) {
          return json(
            {
              error:
                "Payments open soon. This store can't take payment just yet — check back shortly.",
              code: "payments_unavailable",
            },
            503,
          );
        }

        const parsed = parseOrderLines(body);
        const serviceCode = str(body.serviceCode, 120);
        const addressCode = Number(body.addressCode);
        const name = str(body.name, 120);
        const phone = str(body.phone, 30);
        const address = str(body.address, 400);
        const email = str(body.email, 200);
        if (!parsed.ok) return json({ error: parsed.error }, 400);
        if (!serviceCode || !Number.isFinite(addressCode) || !name || !phone || !address) {
          return json({ error: "Missing order details." }, 400);
        }
        if (!isValidPhone(phone, str(body.countryCode, 2) || "NG")) {
          return json({ error: "That phone number doesn't look right." }, 400);
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return json({ error: "That email doesn't look right." }, 400);
        }

        try {
          // Signed by /api/shipping/address (address-place.server.ts).
          const place = await verifyAddressPlace(body.placeToken, addressCode);
          // The rider link exists before the order does: the courier's note
          // (delivery_instructions) is fixed with the rates the label is
          // bought from. The code itself is made with the order, below.
          const origin = new URL(request.url).origin;
          const riderKey = newRiderKey();
          const {
            items,
            storeId,
            requestToken,
            couriers,
            sellerDeliveryKobo,
            selfProductIds,
            sellerDeliversAll,
          } = await fetchRates({
            lines: parsed.lines,
            legacy: parsed.legacy,
            addressCode,
            shipTo: place ?? undefined,
            deliveryInstructions: courierInstructions(riderLink(origin, riderKey)),
          });
          const courier = couriers.find((c) => c.serviceCode === serviceCode);
          if (!courier) return json({ error: "That delivery option is no longer available." }, 409);

          // Out-of-stock check per line, unless the seller sells past zero.
          // Stock is read in the same query that priced the lines, moments ago.
          const shortfall = stockProblem(items, parsed.legacy);
          if (shortfall) return json({ error: shortfall }, 409);

          // Buying at an accepted offer (Make Offer): one piece, at the price the
          // buyer and seller agreed, never anyone else's or a different variant.
          const offerId = str(body.offerId, 60);
          if (offerId) {
            const only = parsed.lines.length === 1 ? parsed.lines[0] : null;
            const agreedKobo = only
              ? await agreedPriceFor({
                  offerId,
                  buyerId: user?.id ?? null,
                  productId: only.productId,
                  variantId: items[0]?.variantId ?? only.variantId,
                })
              : null;
            if (!agreedKobo || items.length !== 1) {
              return json({ error: "That offer can't be used. Open it again from Messages." }, 409);
            }
            items[0].unitPrice = agreedKobo / 100;
            items[0].quantity = 1;
          }

          const itemsKobo = itemsTotalKobo(items);
          const deliveryKobo = Math.round(courier.price * 100);
          const totalKobo = itemsKobo + deliveryKobo;

          const { data: order, error: orderErr } = await supabaseAdmin
            .from("orders")
            .insert({
              buyer_id: user?.id ?? null,
              // An anonymous buyer has no email of their own: like a guest,
              // their updates go to the one they typed.
              guest_email: user && !user.anonymous ? null : email || null,
              store_id: storeId,
              status: "awaiting_payment",
              items_total_kobo: itemsKobo,
              delivery_fee_kobo: deliveryKobo,
              // Platform fee is applied when Paystack splits go live (6%).
              platform_fee_kobo: 0,
              total_kobo: totalKobo,
              // The seller delivering the whole bag is a self-delivered order
              // from the start (self-delivery.ts); otherwise a courier carries
              // it, or the part of it the seller doesn't.
              delivery_method: sellerDeliversAll ? SELF_DELIVERY_METHOD : "courier",
              ship_to: {
                name,
                phone,
                address,
                state: place?.state || null,
                country: place?.country || null,
                addressCode,
                lat: typeof body.lat === "number" ? body.lat : null,
                lng: typeof body.lng === "number" ? body.lng : null,
              },
              shipbubble_request_token: sellerDeliversAll ? null : requestToken,
              courier_service_code: sellerDeliversAll ? null : courier.serviceCode,
              courier_id: sellerDeliversAll ? null : courier.courierId,
              courier_name: sellerDeliversAll ? null : courier.name,
            })
            .select("id, guest_token")
            .single();
          if (orderErr || !order) {
            console.error("order insert failed", orderErr);
            return json({ error: "Couldn't create your order. Try again." }, 500);
          }
          // Tie the offer to this order, so paying for it marks the offer used.
          if (offerId) {
            await offersTable()
              .update({ order_id: order.id, updated_at: new Date().toISOString() })
              .eq("id", offerId)
              .eq("status", "accepted");
          }

          const { error: itemErr } = await supabaseAdmin.from("order_items").insert(
            items.map((item) => ({
              order_id: order.id,
              product_id: item.productId,
              variant_id: item.variantId,
              title: item.title,
              variant_label: item.variantLabel,
              image_url: item.imageUrl,
              unit_price_kobo: unitKobo(item.unitPrice),
              quantity: item.quantity,
              weight_grams: item.weightGrams,
            })),
          );
          if (itemErr) {
            console.error("order item insert failed", itemErr);
            await supabaseAdmin.from("orders").delete().eq("id", order.id);
            return json({ error: "Couldn't create your order. Try again." }, 500);
          }

          // The seller's part of delivery and which pieces they take. The payout
          // reads seller_delivery_kobo, so a failure here fails the order.
          if (selfProductIds.length > 0) {
            const [{ error: feeErr }, { error: selfErr }] = await Promise.all([
              supabaseAdmin
                .from("orders")
                .update({ seller_delivery_kobo: sellerDeliveryKobo })
                .eq("id", order.id),
              supabaseAdmin
                .from("order_items")
                .update({ self_delivered: true })
                .eq("order_id", order.id)
                .in("product_id", selfProductIds),
            ]);
            if (feeErr || selfErr) {
              console.error("order self-delivery write failed", feeErr ?? selfErr);
              await supabaseAdmin.from("order_items").delete().eq("order_id", order.id);
              await supabaseAdmin.from("orders").delete().eq("id", order.id);
              return json({ error: "Couldn't create your order. Try again." }, 500);
            }
          }

          // The buyer's delivery code and the rider link in the courier's
          // note. A failure here doesn't fail the order: the order page makes
          // a code on first view (with a new link), and the buyer can still
          // confirm delivery themselves.
          if (!(await ensureDeliveryCode(order.id, riderKey))) {
            console.error("order created without a delivery code", order.id);
          }

          const reference = orderReference(order.id);
          await supabaseAdmin.from("order_payments").insert({
            order_id: order.id,
            method: "paystack",
            amount_kobo: totalKobo,
            status: "pending",
            reference,
          });

          const orderUrl = `${origin}/order/${order.id}?t=${order.guest_token}`;
          let authorizationUrl: string;
          try {
            const init = await initializeTransaction({
              // `||`, not `??`: an account with an empty email still has the
              // one the buyer typed.
              email: user?.email || email || "orders@oakmonte.store",
              amountKobo: totalKobo,
              reference,
              callbackUrl: orderUrl,
              metadata: { orderId: order.id },
            });
            authorizationUrl = init.authorizationUrl;
          } catch (err) {
            // Nothing was charged, and the buyer will try again: take the
            // order back out so every retry doesn't leave an unpaid order on
            // the seller's list.
            const message = err instanceof Error ? err.message : String(err);
            console.error("paystack init failed", order.id, message);
            await discardOrder(order.id);
            return json({ error: paystackErrorMessage(message), code: "payment_init_failed" }, 502);
          }
          return json({
            orderId: order.id,
            token: order.guest_token,
            orderUrl,
            authorizationUrl,
            totalKobo,
          });
        } catch (err) {
          if (err instanceof ShippingError && err.status !== 502) {
            return json({ error: err.message }, err.status);
          }
          console.error("create order failed", err);
          return json({ error: "Couldn't place your order. Try again in a moment." }, 502);
        }
      },
    },
  },
});

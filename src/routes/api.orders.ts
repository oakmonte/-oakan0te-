import { createFileRoute } from "@tanstack/react-router";
import { clientIp } from "@/lib/client-ip";
import { isValidPhone } from "@/lib/phone";
import { agreedPriceFor, offersTable } from "@/lib/offers.server";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { getRequestUser } from "@/lib/server-auth";
import { fetchRates, ShippingError } from "@/lib/shipping.server";
import { addressNames, verifyAddressPlace } from "@/lib/address-place.server";
import {
  initializeTransaction,
  orderReference,
  paystackConfigured,
  verifyTransaction,
} from "@/lib/paystack.server";
import { itemsTotalKobo, parseOrderLines, stockProblem, unitKobo } from "@/lib/order-lines";
import { SELF_DELIVERY_METHOD } from "@/lib/self-delivery";
import { courierInstructions, riderPage } from "@/lib/delivery-code";
import { ensureDeliveryCode } from "@/lib/delivery-code.server";
import { totalWentUp } from "@/lib/checkout-form";
import { rememberCheckoutAnalytics } from "@/lib/checkout-analytics.server";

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

/** True only when Paystack says this order's payment didn't go through (and
 *  isn't in progress). Unreachable or unsure counts as not abandoned. */
async function abandonedAtPaystack(orderId: string): Promise<boolean> {
  try {
    const v = await verifyTransaction(orderReference(orderId));
    return v.status === "abandoned" || v.status === "failed";
  } catch {
    return false;
  }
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
        const ip = clientIp(request);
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
          // No courier recognised it (code 0): the state its fee is priced on
          // has to be in the address the seller will deliver to.
          if (addressCode <= 0 && (!place || !addressNames(address, place.state))) {
            return json({ error: "Check your address again." }, 400);
          }
          // An agreed price can be for several pieces: weigh the parcel for
          // that many, or the courier is priced (and later booked) for one.
          // Whether the offer may be used at all is checked again below.
          {
            const topOffer = str(body.offerId, 60);
            for (const line of parsed.lines) {
              const id = topOffer && parsed.lines.length === 1 ? topOffer : line.offerId;
              if (!id) continue;
              const agreed = await agreedPriceFor({
                offerId: id,
                buyerId: user?.id ?? null,
                productId: line.productId,
                variantId: line.variantId ?? null,
              });
              if (agreed) line.quantity = agreed.quantity;
            }
          }
          // The courier's note (delivery_instructions) is fixed with the
          // rates the label is bought from: it points the rider at the rider
          // page. The codes themselves are made with the order, below.
          const origin = new URL(request.url).origin;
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
            deliveryInstructions: courierInstructions(riderPage(origin)),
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
            const agreed = only
              ? await agreedPriceFor({
                  offerId,
                  buyerId: user?.id ?? null,
                  productId: only.productId,
                  variantId: items[0]?.variantId ?? only.variantId,
                })
              : null;
            if (!agreed || items.length !== 1) {
              return json({ error: "That offer can't be used. Open it again from Messages." }, 409);
            }
            items[0].unitPrice = agreed.kobo / 100;
            items[0].quantity = agreed.quantity;
          }

          // Bag lines at an agreed price (a seller's private price from
          // Messages, or an accepted offer, added to the bag): each one checked
          // like Buy Now's -- this buyer's, this exact variant, still unbought --
          // and charged its agreed price for one piece. Never the bag's number.
          const lineOfferIds: string[] = [];
          if (!offerId) {
            for (const line of parsed.lines) {
              if (!line.offerId) continue;
              const item = items.find((i) => i.variantId === line.variantId);
              const agreed = item
                ? await agreedPriceFor({
                    offerId: line.offerId,
                    buyerId: user?.id ?? null,
                    productId: line.productId,
                    variantId: item.variantId,
                  })
                : null;
              if (!item || !agreed || lineOfferIds.includes(line.offerId)) {
                return json(
                  {
                    error:
                      "One of your private prices can't be used any more. Remove it from your cart and add it again from Messages.",
                  },
                  409,
                );
              }
              item.unitPrice = agreed.kobo / 100;
              item.quantity = agreed.quantity;
              lineOfferIds.push(line.offerId);
            }
          }
          // An agreed price can cover several pieces: stock is checked again
          // for the number it's actually for.
          if (offerId || lineOfferIds.length > 0) {
            const offerShortfall = stockProblem(items, parsed.legacy);
            if (offerShortfall) return json({ error: offerShortfall }, 409);
          }
          const offerIds = offerId ? [offerId] : lineOfferIds;

          // One unpaid order per agreed price. An unpaid order stays payable
          // (its page restarts payment), and only the order an offer is tied
          // to marks it used, so a second order at the same price could be
          // paid too. Send the buyer back to the one they started instead.
          // What each offer is tied to now: the claim below only succeeds if
          // it's still that, so two checkouts racing at one price can't both
          // tie (and both pay) an order.
          const tiedBefore = new Map<string, string | null>();
          if (offerIds.length > 0) {
            const { data: tied } = await offersTable().select("id, order_id").in("id", offerIds);
            for (const t of tied ?? []) tiedBefore.set(t.id, t.order_id ?? null);
            const tiedOrderIds = [
              ...new Set((tied ?? []).map((t) => t.order_id).filter((id): id is string => !!id)),
            ];
            if (tiedOrderIds.length > 0) {
              const { data: open } = await supabaseAdmin
                .from("orders")
                .select("id, guest_token")
                .in("id", tiedOrderIds)
                .in("status", ["awaiting_payment", "awaiting_acceptance"])
                .limit(1);
              let pending = open?.[0];
              // Unpaid by Paystack's own account (the buyer backed out of its
              // page): close that order and let the price go, or the offer is
              // locked to a dead order for good. Closed, not deleted -- if its
              // old payment page is paid later, the payment is refunded
              // (settlePaystackPayment), never lost.
              if (pending && (await abandonedAtPaystack(pending.id))) {
                const { data: closed } = await supabaseAdmin
                  .from("orders")
                  .update({ status: "cancelled", updated_at: new Date().toISOString() })
                  .eq("id", pending.id)
                  .eq("status", "awaiting_payment")
                  .select("id");
                if (closed?.length) {
                  await offersTable()
                    .update({ order_id: null, updated_at: new Date().toISOString() })
                    .eq("order_id", pending.id)
                    .eq("status", "accepted");
                  for (const [id, was] of tiedBefore) {
                    if (was === pending.id) tiedBefore.set(id, null);
                  }
                  pending = undefined;
                }
              }
              if (pending) {
                return json(
                  {
                    error:
                      "You've already started an order at this price. Taking you to it to finish paying.",
                    code: "offer_order_open",
                    // The offer is this buyer's (checked above), so the order
                    // it's tied to is theirs too.
                    orderUrl: `${origin}/order/${pending.id}?t=${pending.guest_token}`,
                  },
                  409,
                );
              }
            }
          }

          const itemsKobo = itemsTotalKobo(items);
          const deliveryKobo = Math.round(courier.price * 100);
          const totalKobo = itemsKobo + deliveryKobo;
          // Never charge more than the Pay button said without saying so first.
          if (totalWentUp(body.shownTotalKobo, totalKobo)) {
            return json(
              {
                error: `The total is now ₦${(totalKobo / 100).toLocaleString("en-NG")}. Prices moved while you were here. Tap Pay again if that's fine.`,
                code: "total_changed",
                totalKobo,
              },
              409,
            );
          }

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
          // Tie the offers to this order, so paying for it marks them used.
          // Compare-and-set on what each was tied to when checked: if another
          // checkout tied one first, this order is withdrawn (the buyer can
          // finish the other one) and the offers it did claim go back.
          if (offerIds.length > 0) {
            const claimed: string[] = [];
            let lost = false;
            for (const id of offerIds) {
              const before = tiedBefore.get(id) ?? null;
              let q = offersTable()
                .update({ order_id: order.id, updated_at: new Date().toISOString() })
                .eq("id", id)
                .eq("status", "accepted");
              q = before ? q.eq("order_id", before) : q.is("order_id", null);
              const { data: won, error: tieErr } = await q.select("id");
              if (tieErr || !won?.length) {
                lost = true;
                break;
              }
              claimed.push(id);
            }
            if (lost) {
              for (const id of claimed) {
                const before = tiedBefore.get(id) ?? null;
                await offersTable()
                  .update({ order_id: before })
                  .eq("id", id)
                  .eq("order_id", order.id);
              }
              await supabaseAdmin.from("orders").delete().eq("id", order.id);
              return json(
                {
                  error:
                    "This price is already being used for another order. Check your orders, or try again in a moment.",
                },
                409,
              );
            }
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

          // The buyer's delivery code and the seller's pickup PIN. A failure
          // here doesn't fail the order: the order page makes them on first
          // view, and the buyer can still confirm delivery themselves.
          if (!(await ensureDeliveryCode(order.id))) {
            console.error("order created without a delivery code", order.id);
          }

          const reference = orderReference(order.id);
          const { error: payErr } = await supabaseAdmin.from("order_payments").insert({
            order_id: order.id,
            method: "paystack",
            amount_kobo: totalKobo,
            status: "pending",
            reference,
          });
          // Without this row a payment can't be matched to the order: the
          // buyer would be charged for an order that never moves. Stop here.
          if (payErr) {
            console.error("order payment insert failed", order.id, payErr);
            await discardOrder(order.id);
            return json({ error: "Couldn't create your order. Try again." }, 500);
          }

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
          await rememberCheckoutAnalytics(order.id, request.headers.get("X-PostHog-Distinct-ID"));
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

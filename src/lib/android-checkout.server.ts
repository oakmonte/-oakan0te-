import { createHmac, randomUUID } from "node:crypto";
import { createMyAnonClient } from "@/lib/integrations/my-supabase/client";
import { itemsTotalKobo, parseOrderLines, priceLines, stockProblem } from "@/lib/order-lines";
import {
  initializeTransaction,
  verifyPaystackSignature,
  verifyTransaction,
} from "@/lib/paystack.server";
import { getRequestUser } from "@/lib/server-auth";

const headers = {
  "Access-Control-Allow-Origin": "https://localhost",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Cache-Control": "no-store",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const referenceFormat = /^android-test-[a-f0-9-]{36}$/;
const uuidFormat = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export const androidCheckoutOptions = () => new Response(null, { status: 204, headers });

export async function androidCheckout(request: Request) {
  const secret = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (process.env.VERCEL_ENV === "production" || !secret?.startsWith("sk_test_"))
    return json({ error: "Test payments are unavailable on this server." }, 503);
  const user = await getRequestUser(request);
  if (!user?.email || user.anonymous)
    return json({ error: "Sign in with your Oakmonte email to test checkout." }, 401);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return json({ error: "Invalid checkout request." }, 400);

  try {
    if (body.action === "verify") {
      const { reference, total, proof } = body;
      if (
        typeof reference !== "string" ||
        !referenceFormat.test(reference) ||
        typeof total !== "number" ||
        !Number.isSafeInteger(total) ||
        typeof proof !== "string" ||
        !/^[a-f0-9]{128}$/.test(proof) ||
        !verifyPaystackSignature(`${user.id}:${reference}:${total}`, proof, secret)
      )
        return json({ error: "That test payment receipt is invalid." }, 400);

      const payment = await verifyTransaction(reference);
      if (payment.status !== "success") return json({ paid: false });
      if (
        payment.domain !== "test" ||
        payment.currency !== "NGN" ||
        payment.reference !== reference ||
        payment.amountKobo !== total
      )
        return json({ error: "Paystack couldn’t confirm the expected test payment." }, 409);
      return json({ paid: true, total });
    }

    if (body.action !== "quote" && body.action !== "start")
      return json({ error: "Invalid checkout action." }, 400);
    const lines = parseOrderLines(body);
    if (!lines.ok) return json({ error: lines.error }, 400);
    if (
      lines.legacy ||
      lines.lines.some(
        (line) =>
          !uuidFormat.test(line.productId) ||
          !line.variantId ||
          !uuidFormat.test(line.variantId) ||
          line.offerId,
      )
    )
      return json({ error: "Choose the products and variants in your bag again." }, 400);
    const catalogue = createMyAnonClient();
    const { data, error } = await catalogue
      .from("products")
      .select(
        "id,title,store_id,product_variants(id,price,weight_grams,option1_value,option2_value,option3_value,main_image_url,stock_qty,continue_selling_out_of_stock)",
      )
      .eq("status", "active")
      .in("id", [...new Set(lines.lines.map((line) => line.productId))]);
    if (error) throw error;
    const priced = priceLines(lines.lines, data, false);
    if (!priced.ok) return json({ error: priced.error }, priced.status);
    const shortfall = stockProblem(priced.items, false);
    if (shortfall) return json({ error: shortfall }, 409);
    const total = itemsTotalKobo(priced.items);
    if (!Number.isSafeInteger(total) || total <= 0)
      return json({ error: "This bag doesn’t have a valid total." }, 422);
    if (body.action === "quote") return json({ total });
    if (body.total !== total)
      return json({ error: "The total changed. Refresh the quote before paying." }, 409);

    const reference = `android-test-${randomUUID()}`;
    const proof = createHmac("sha512", secret)
      .update(`${user.id}:${reference}:${total}`)
      .digest("hex");
    const callbackUrl = new URL("/api/checkout/status?android_return=1", request.url).href;
    const payment = await initializeTransaction({
      email: user.email,
      amountKobo: total,
      reference,
      callbackUrl,
    });
    return json({ reference, proof, total, url: payment.authorizationUrl });
  } catch {
    return json({ error: "Couldn’t connect to test checkout. Try again shortly." }, 502);
  }
}

import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { getRequestUser } from "@/lib/server-auth";
import { offersTable } from "@/lib/offers.server";
import { CONTACT_BLOCKED_MESSAGE, findContactDetails } from "@/lib/chat/contact-filter";
import { chatError, insertMessage, privateJson, requireCaller } from "@/lib/chat/chat.server";
import type { MessageRow } from "@/lib/chat/db";
import { notifyNewMessage, withTimeout } from "@/lib/push.server";
import type { Json } from "@/lib/integrations/my-supabase/types";

// A seller's private prices, sent from a chat with one buyer (the tag button
// beside + in the composer). Each piece becomes a Make Offer row that starts
// already accepted, so the rest is Make Offer's: checkout charges its agreed
// price for that buyer and that variant only (agreedPriceFor), paying marks it
// used, and it shows in both sides' Offers tab. The store's public price never
// changes, and nobody but that buyer can buy at it.
//
// GET    ?storeId=   the store's live pieces and their variants, to pick from
// DELETE { offerId }  takes a price back (its card was deleted for everyone)
// POST { storeId, conversationId, items: [{ productId, variantId, price, quantity? }], note? }
//      price is per piece; quantity (1-20, default 1) is how many it covers
//      one card (message) per piece, each with its own Buy button
//
// The store is checked against the session (owner_id), the chat against the
// caller's own access (RLS on conversations/messages), and the buyer is the
// chat's other member -- never a value from the request.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NOTE = 300;
/** Pieces in one send. */
export const MAX_PRIVATE_PRICE_ITEMS = 10;

const hits = new Map<string, number[]>();
function limited(key: string) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > 20;
}

/** The store, if the caller owns it; its name goes on the cards (the bag
 *  groups lines by store). */
async function ownStore(userId: string, storeId: string) {
  if (!UUID.test(storeId)) return null;
  const { data } = await supabaseAdmin
    .from("stores")
    .select("id, brand_name")
    .eq("id", storeId)
    .eq("owner_id", userId)
    .maybeSingle();
  return data
    ? { id: data.id as string, name: (data.brand_name as string | null) ?? "Store" }
    : null;
}

const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString()}`;
const optionLabel = (v: {
  option1_value: string | null;
  option2_value: string | null;
  option3_value: string | null;
}) => [v.option1_value, v.option2_value, v.option3_value].filter(Boolean).join(" / ") || null;

export type PrivatePricePiece = {
  productId: string;
  title: string;
  image: string | null;
  variants: { id: string; label: string | null; price: number | null; image: string | null }[];
};

type Item = { productId: string; variantId: string; priceKobo: number; quantity: number };

/** Mirrors offers_quantity_range (and MAX_LINE_QTY, one order line's most). */
export const MAX_PRIVATE_PRICE_QTY = 20;

/** Reads and checks the request's items: ids well-formed, prices sane, no
 *  variant twice. */
function parseItems(raw: unknown): Item[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return "Pick a piece.";
  if (raw.length > MAX_PRIVATE_PRICE_ITEMS) {
    return `Send at most ${MAX_PRIVATE_PRICE_ITEMS} pieces at a time.`;
  }
  const items: Item[] = [];
  for (const entry of raw) {
    const e = (entry ?? {}) as Record<string, unknown>;
    const productId = typeof e.productId === "string" ? e.productId : "";
    const variantId = typeof e.variantId === "string" ? e.variantId : "";
    if (!UUID.test(productId) || !UUID.test(variantId)) return "Pick a piece.";
    const price = Number(e.price);
    const priceKobo = Math.round(price * 100);
    if (!Number.isFinite(price) || priceKobo < 100 || priceKobo > 2_000_000_000) {
      return "Enter a price for every piece.";
    }
    const quantity = e.quantity === undefined ? 1 : Number(e.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_PRIVATE_PRICE_QTY) {
      return `Pick between 1 and ${MAX_PRIVATE_PRICE_QTY} pieces.`;
    }
    if (items.some((i) => i.variantId === variantId)) return "That piece is in there twice.";
    items.push({ productId, variantId, priceKobo, quantity });
  }
  return items;
}

export const Route = createFileRoute("/api/store/private-prices")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const user = await getRequestUser(request);
        if (!user || user.anonymous) return chatError("Not signed in", 401);
        const storeId = new URL(request.url).searchParams.get("storeId") ?? "";
        if (!(await ownStore(user.id, storeId))) return chatError("Not found", 404);

        const { data: products, error } = await supabaseAdmin
          .from("products")
          .select("id, title")
          .eq("store_id", storeId)
          .eq("status", "active")
          .order("created_at", { ascending: false })
          .limit(300);
        if (error) {
          console.error("private prices: products failed", error);
          return chatError("Couldn't load your pieces.", 500);
        }
        // In batches: 300 ids in one query would be one over-long URL.
        const ids = (products ?? []).map((p) => p.id);
        const variants: {
          id: string;
          product_id: string;
          price: number | null;
          main_image_url: string | null;
          option1_value: string | null;
          option2_value: string | null;
          option3_value: string | null;
        }[] = [];
        for (let i = 0; i < ids.length; i += 60) {
          const { data, error: variantErr } = await supabaseAdmin
            .from("product_variants")
            .select(
              "id, product_id, price, main_image_url, option1_value, option2_value, option3_value",
            )
            .in("product_id", ids.slice(i, i + 60));
          if (variantErr) {
            console.error("private prices: variants failed", variantErr);
            return chatError("Couldn't load your pieces.", 500);
          }
          variants.push(...(data ?? []));
        }
        const byProduct = new Map<string, PrivatePricePiece["variants"]>();
        for (const v of variants) {
          const list = byProduct.get(v.product_id) ?? [];
          list.push({
            id: v.id,
            label: optionLabel(v),
            price: v.price == null ? null : Number(v.price),
            image: v.main_image_url ?? null,
          });
          byProduct.set(v.product_id, list);
        }
        const pieces: PrivatePricePiece[] = (products ?? [])
          .map((p) => {
            const vs = byProduct.get(p.id) ?? [];
            return {
              productId: p.id,
              title: p.title ?? "Untitled",
              image: vs.find((v) => v.image)?.image ?? null,
              variants: vs,
            };
          })
          .filter((p) => p.variants.length > 0);
        return privateJson({ pieces });
      },

      POST: async ({ request }: { request: Request }) => {
        const caller = await requireCaller(request);
        if (!caller.ok) return caller.response;
        const user = await getRequestUser(request);
        if (!user || user.anonymous) return chatError("Not signed in", 401);
        if (limited(user.id)) return chatError("Too many prices. Wait a minute.", 429);

        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        const storeId = typeof body?.storeId === "string" ? body.storeId : "";
        const conversationId = typeof body?.conversationId === "string" ? body.conversationId : "";
        const note = (typeof body?.note === "string" ? body.note : "").trim().slice(0, MAX_NOTE);
        if (!UUID.test(conversationId)) return chatError("Not found", 404);
        const items = parseItems(body?.items);
        if (typeof items === "string") return chatError(items, 400);
        if (note && findContactDetails(note)) {
          return chatError(CONTACT_BLOCKED_MESSAGE, 422, "contact_details");
        }
        const store = await ownStore(user.id, storeId);
        if (!store) return chatError("Not found", 404);

        // Every piece must be this store's, live, and the variant its own --
        // checked for all of them before anything is written.
        const { data: variants } = await supabaseAdmin
          .from("product_variants")
          .select(
            "id, product_id, price, main_image_url, option1_value, option2_value, option3_value, products!inner(id, title, store_id, status)",
          )
          .in(
            "id",
            items.map((i) => i.variantId),
          );
        const found = new Map((variants ?? []).map((v) => [v.id, v]));
        for (const item of items) {
          const v = found.get(item.variantId);
          const product = v?.products as unknown as
            | { store_id: string; status: string }
            | undefined;
          if (
            !v ||
            v.product_id !== item.productId ||
            !product ||
            product.store_id !== storeId ||
            product.status !== "active"
          ) {
            return chatError("One of these pieces isn't available any more.", 404);
          }
        }

        // The chat: read as the caller, so one they aren't in reads as not
        // found. Only a two-person chat; the buyer is the other member.
        const { db, me } = caller.value;
        const { data: convo } = await db
          .from("conversations")
          .select("id, kind")
          .eq("id", conversationId)
          .maybeSingle();
        if (!convo || convo.kind !== "direct") return chatError("Not found", 404);
        // Read past RLS: a member can only see their OWN membership row, so
        // the caller's client always counted one member and every send came
        // back "Not found". Membership itself was settled by the read above.
        const { data: members } = await supabaseAdmin
          .from("conversation_members")
          .select("user_id")
          .eq("conversation_id", conversationId);
        const memberIds = (members ?? []).map((m) => m.user_id);
        const buyerId = memberIds.find((id) => id !== me);
        if (memberIds.length !== 2 || !memberIds.includes(me) || !buyerId) {
          return chatError("Not found", 404);
        }

        // One card per piece, in the order picked. The seller's note goes on
        // the first; the rest carry a plain line (a text message needs one).
        const sent: MessageRow[] = [];
        for (const [index, item] of items.entries()) {
          const v = found.get(item.variantId)!;
          const product = v.products as unknown as { title: string | null };
          const listKobo = v.price == null ? null : Math.round(Number(v.price) * 100);
          const { data: offer, error: offerErr } = await offersTable()
            .insert({
              store_id: storeId,
              product_id: item.productId,
              variant_id: item.variantId,
              buyer_id: buyerId,
              list_price_kobo: listKobo ?? item.priceKobo,
              amount_kobo: item.priceKobo,
              agreed_kobo: item.priceKobo,
              quantity: item.quantity,
              status: "accepted",
            })
            .select("id")
            .single();
          if (offerErr || !offer) {
            console.error("private price insert failed", offerErr);
            continue;
          }
          const each = item.quantity > 1 ? ` each for ${item.quantity}` : "";
          const text =
            index === 0 && note ? note : `A price just for you: ${naira(item.priceKobo)}${each}`;
          try {
            // Sent as the seller, so the chat's own RLS (membership, blocks)
            // decides whether it goes through.
            sent.push(
              await insertMessage(caller.value, {
                id: crypto.randomUUID(),
                conversationId,
                kind: "text",
                body: text,
                mediaPath: null,
                meta: {
                  offer: {
                    id: offer.id,
                    productId: item.productId,
                    variantId: item.variantId,
                    title: product.title ?? "Untitled",
                    variantLabel: optionLabel(v),
                    image: v.main_image_url ?? null,
                    price: item.priceKobo / 100,
                    quantity: item.quantity,
                    listPrice: listKobo == null ? null : listKobo / 100,
                    storeId,
                    storeName: store.name,
                  },
                } as Json,
                replyToId: null,
                forwarded: false,
              }),
            );
          } catch (err) {
            // No card, no price: take it back so it can't sit unseen.
            await offersTable().delete().eq("id", offer.id).eq("status", "accepted");
            console.error("private price message failed", err);
            // A block or a lost chat fails every piece the same way.
            if (sent.length === 0) break;
          }
        }

        if (sent.length === 0) return chatError("Couldn't send the prices. Try again.", 500);
        // One notification for the lot, not one per card.
        await withTimeout(
          notifyNewMessage({
            conversationId,
            senderId: me,
            kind: "text",
            body:
              sent.length === 1
                ? (sent[0].body ?? "A price just for you")
                : `${sent.length} prices just for you`,
          }),
        );
        return privateJson({ messages: sent, failed: items.length - sent.length }, { status: 201 });
      },

      DELETE: async ({ request }: { request: Request }) => {
        const user = await getRequestUser(request);
        if (!user || user.anonymous) return chatError("Not signed in", 401);
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        const offerId = typeof body?.offerId === "string" ? body.offerId : "";
        if (!UUID.test(offerId)) return chatError("Not found", 404);
        const { data: offer } = await offersTable()
          .select("id, store_id")
          .eq("id", offerId)
          .maybeSingle();
        // Already gone: nothing to take back.
        if (!offer) return privateJson({ ok: true });
        if (!(await ownStore(user.id, offer.store_id))) return chatError("Not found", 404);
        // Only while it can still be bought; a bought one stays on the record.
        const { error } = await offersTable().delete().eq("id", offerId).eq("status", "accepted");
        if (error) {
          console.error("private price withdraw failed", error);
          return chatError("Could not delete the message", 500);
        }
        return privateJson({ ok: true });
      },
    },
  },
});

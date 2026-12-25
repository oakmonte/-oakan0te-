import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { emailOrigin, sendEmail } from "@/lib/email.server";
import type { EmailContent } from "@/lib/email";
import { sendToUser } from "@/lib/push.server";
import { REPORT_WINDOW_HOURS } from "@/lib/delivery-code";
import { nairaFromKobo } from "@/lib/order-format";
import { orderRef } from "@/lib/order-status";
import { AUTO_RELEASE_DAYS, ASK_BUYER_DAY } from "@/lib/self-delivery";

// Things somebody has to hear about even without the app: a buyer whose order
// was paid, sent, cancelled or refunded, a seller with an order to send, or
// whose payout bank account changed. Someone with an account gets a push, a
// message from Oakmonte in their support chat, and an email; someone who
// checked out as a guest gets the email, if they gave an address. Emails go
// out once RESEND_API_KEY is set (email.server.ts).
//
// Never throws: a notice must not undo what it reports.

/** Marks a support message nobody typed, so it doesn't count as staff having
 *  answered (api.staff.inbox.ts). */
export const AUTO_NOTICE = { auto: true } as const;

type Words = { title: string; body: string };

async function emailOf(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("profiles")
    .select("personal_email")
    .eq("id", userId)
    .maybeSingle();
  return data?.personal_email || null;
}

/** The same words by email, with a button to `path`. */
async function emailNotice(
  to: string | null,
  words: Words,
  opts: { key: string; path: string; button: string; rows?: EmailContent["rows"] },
) {
  if (!to) return;
  await sendEmail({
    to,
    key: opts.key,
    content: {
      title: words.title,
      paragraphs: [words.body],
      rows: opts.rows,
      button: { label: opts.button, url: `${emailOrigin()}${opts.path}` },
    },
  });
}

/** A push and a support message, for someone with an account. */
async function notice(userId: string, message: Words & { url: string }) {
  try {
    const [, saved] = await Promise.all([
      sendToUser(userId, { ...message, kind: "order", channel: "orders" }),
      supabaseAdmin.from("support_messages").insert({
        user_id: userId,
        sender: "support",
        body: `${message.title}\n\n${message.body}`,
        media_meta: AUTO_NOTICE,
      }),
    ]);
    if (saved.error) console.error("notice not saved", userId, saved.error.message);
  } catch (err) {
    console.error("notice failed", userId, err);
  }
}

export type BuyerNotice =
  /** Their payment went through: a receipt, by email only. */
  | "paid"
  /** The seller says it's on its way. */
  | "sent"
  /** A courier is booked for it. */
  | "booked"
  /** The courier says it arrived; no code was entered. */
  | "arrived"
  /** ASK_BUYER_DAY days on: did it come? */
  | "ask"
  | "ask_courier"
  /** It won't be sent (declined, or never sent), and the money goes back. */
  | "closed"
  /** Oakmonte settled a problem by refunding them. */
  | "refunded";

/** The words, apart from sending them so they can be read in one place. */
export function buyerNotice(kind: BuyerNotice, store: string, ref: string) {
  switch (kind) {
    case "paid":
      return {
        title: `Your order from ${store} is confirmed`,
        body: `We've got your payment for ${ref}, and ${store} is getting it ready. Oakmonte holds your money until you have your order. Keep this email: the button below opens your order and your delivery code, so don't forward it.`,
      };
    case "closed":
      return {
        title: `Your order from ${store} was cancelled`,
        body: `${ref} won't be sent, and your money is going back to the card or account you paid with. Banks can take a few working days to show it. Your order page has the details.`,
      };
    case "refunded":
      return {
        title: `You're being refunded for your order from ${store}`,
        body: `Oakmonte looked into ${ref} and is sending your money back to the card or account you paid with. Banks can take a few working days to show it.`,
      };
    case "sent":
      return {
        title: `Your order from ${store} is on its way`,
        body: `${store} is delivering ${ref}. When it's in your hands, give them your delivery code from your order page. If it doesn't come, tap Report a problem there. They aren't paid until you confirm it.`,
      };
    case "booked":
      return {
        title: `A courier is booked for your order from ${store}`,
        body: `${ref} is being handed to the courier. When it's in your hands, give the rider your delivery code from your order page. If it doesn't come, tap Report a problem there.`,
      };
    case "arrived":
      return {
        title: `Did your order from ${store} arrive?`,
        body: `The courier says ${ref} was delivered. If anything's wrong, report it on your order page within ${REPORT_WINDOW_HOURS} hours. After that the seller is paid.`,
      };
    case "ask":
      return {
        title: `Did your order from ${store} arrive?`,
        body: `${ref} was sent ${ASK_BUYER_DAY} days ago. If you have it, tap "I've received it" on your order page. If you don't, tap Report a problem and we'll look into it.`,
      };
    case "ask_courier":
      return {
        title: `Did your order from ${store} arrive?`,
        body: `The courier collected ${ref} ${ASK_BUYER_DAY} days ago. If it hasn't come, tap Report a problem on your order page: the seller is paid ${AUTO_RELEASE_DAYS} days after it was collected if we don't hear from you.`,
      };
  }
}

/** What was bought and what it cost, for the receipt. */
async function receiptRows(order: {
  id: string;
  delivery_fee_kobo: number;
  total_kobo: number;
}): Promise<EmailContent["rows"]> {
  const { data: items } = await supabaseAdmin
    .from("order_items")
    .select("title, variant_label, unit_price_kobo, quantity")
    .eq("order_id", order.id);
  return [
    ...(items ?? []).map((i) => ({
      label: `${i.quantity > 1 ? `${i.quantity} × ` : ""}${i.title}${i.variant_label ? ` (${i.variant_label})` : ""}`,
      value: nairaFromKobo(i.unit_price_kobo * i.quantity),
    })),
    {
      label: "Delivery",
      value: order.delivery_fee_kobo > 0 ? nairaFromKobo(order.delivery_fee_kobo) : "Free",
    },
    { label: "Total", value: nairaFromKobo(order.total_kobo), strong: true },
  ];
}

export async function tellBuyer(orderId: string, kind: BuyerNotice): Promise<void> {
  try {
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id, buyer_id, guest_email, guest_token, store_id, delivery_fee_kobo, total_kobo")
      .eq("id", orderId)
      .maybeSingle();
    if (!order) return;
    const [{ data: store }, email, rows] = await Promise.all([
      order.store_id
        ? supabaseAdmin.from("stores").select("brand_name").eq("id", order.store_id).maybeSingle()
        : Promise.resolve({ data: null }),
      order.guest_email || (order.buyer_id ? emailOf(order.buyer_id) : null),
      kind === "paid" ? receiptRows(order) : undefined,
    ]);
    const words = buyerNotice(kind, store?.brand_name?.trim() || "the seller", orderRef(orderId));
    await Promise.all([
      // Someone who just paid is looking at the order page already.
      order.buyer_id && kind !== "paid"
        ? notice(order.buyer_id, { ...words, url: `/order/${orderId}` })
        : null,
      // With the order's own key, so it opens in whichever browser or app the
      // email is read in, signed in or not.
      emailNotice(email, words, {
        key: `buyer-${kind}-${orderId}`,
        path: `/order/${orderId}?t=${order.guest_token}`,
        button: "Open your order",
        rows,
      }),
    ]);
  } catch (err) {
    console.error("buyer notice failed", orderId, kind, err);
  }
}

export type SellerNotice =
  | { kind: "new_order" }
  /** Paid `days` ago and still not sent (unsent-orders.ts). */
  | { kind: "unsent"; days: number }
  | { kind: "courier_cancelled" };

export function sellerNotice(notice: SellerNotice, store: string, ref: string): Words {
  switch (notice.kind) {
    case "new_order":
      return {
        title: `New order for ${store}`,
        body: `${ref} is paid. Pack it and send it from your order page. You're paid once the buyer has it.`,
      };
    case "unsent":
      return {
        title: `A buyer is waiting for ${ref}`,
        body: `They paid ${notice.days} days ago and it hasn't been sent. Send it, or decline it so they get their money back.`,
      };
    case "courier_cancelled":
      return {
        title: `The courier cancelled ${ref}`,
        body: `It's back with ${store}. Book the courier again, deliver it yourself, or decline the order so the buyer gets their money back.`,
      };
  }
}

/** Emails a store's owner about an order. Their phone hears separately
 *  (push.server.ts), which a seller without the app never does. */
export async function emailSeller(orderId: string, what: SellerNotice): Promise<void> {
  try {
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id, store_id, delivery_fee_kobo, total_kobo")
      .eq("id", orderId)
      .maybeSingle();
    // A deleted store's order has no seller to tell.
    if (!order?.store_id) return;
    const { data: store } = await supabaseAdmin
      .from("stores")
      .select("owner_id, brand_name")
      .eq("id", order.store_id)
      .maybeSingle();
    if (!store?.owner_id) return;
    const [email, rows] = await Promise.all([
      emailOf(store.owner_id),
      what.kind === "new_order" ? receiptRows(order) : undefined,
    ]);
    const words = sellerNotice(what, store.brand_name?.trim() || "your store", orderRef(orderId));
    await emailNotice(email, words, {
      key: `seller-${what.kind}${what.kind === "unsent" ? `-${what.days}` : ""}-${orderId}`,
      path: `/store/orders/${orderId}`,
      button: "Open the order",
      rows,
    });
  } catch (err) {
    console.error("seller email failed", orderId, what.kind, err);
  }
}

/** Something about their account or store, every way we can reach them. */
export async function tellOwner(
  ownerId: string,
  words: Words,
  opts: { key: string; path: string; button: string },
): Promise<void> {
  await Promise.all([
    notice(ownerId, { ...words, url: opts.path }),
    emailOf(ownerId)
      .then((email) => emailNotice(email, words, opts))
      .catch((err) => console.error("owner email failed", ownerId, err)),
  ]);
}

/** The seller's payout account was just changed, by whoever is signed in. */
export async function tellBankChanged(
  ownerId: string,
  change: { storeName: string | null; bankName: string; masked: string; holdHours: number },
): Promise<void> {
  const words = {
    title: "Your payout bank account was changed",
    body: `Payouts${change.storeName ? ` for ${change.storeName}` : ""} now go to ${change.bankName} ${change.masked}. If this was you, there's nothing to do: payouts to it start after ${change.holdHours} hours. If it wasn't, change your password and message us in Oakmonte's support chat right away.`,
  };
  await tellOwner(ownerId, words, {
    key: `bank-${ownerId}-${Date.now()}`,
    path: "/store/finance",
    button: "Check your payout account",
  });
}

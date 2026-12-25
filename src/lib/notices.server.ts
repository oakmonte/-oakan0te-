import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { sendToUser } from "@/lib/push.server";
import { REPORT_WINDOW_HOURS } from "@/lib/delivery-code";
import { orderRef } from "@/lib/order-status";
import { AUTO_RELEASE_DAYS, ASK_BUYER_DAY } from "@/lib/self-delivery";

// Things somebody has to hear about even without the app: a buyer whose order
// was sent (a clock may be running on their money), a seller whose payout bank
// account changed. Each goes out as a push, and as a message from Oakmonte in
// their support chat, which reaches everyone with an account. Someone who
// checked out as a guest has neither: their order page says the same things.
//
// Never throws: a notice must not undo what it reports.

/** Marks a support message nobody typed, so it doesn't count as staff having
 *  answered (api.staff.inbox.ts). */
export const AUTO_NOTICE = { auto: true } as const;

async function notice(userId: string, message: { title: string; body: string; url: string }) {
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
  /** The seller says it's on its way. */
  | "sent"
  /** A courier is booked for it. */
  | "booked"
  /** The courier says it arrived; no code was entered. */
  | "arrived"
  /** ASK_BUYER_DAY days on: did it come? */
  | "ask"
  | "ask_courier";

/** The words, apart from sending them so they can be read in one place. */
export function buyerNotice(kind: BuyerNotice, store: string, ref: string) {
  switch (kind) {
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

export async function tellBuyer(orderId: string, kind: BuyerNotice): Promise<void> {
  try {
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("buyer_id, store_id")
      .eq("id", orderId)
      .maybeSingle();
    if (!order?.buyer_id) return;
    const { data: store } = order.store_id
      ? await supabaseAdmin
          .from("stores")
          .select("brand_name")
          .eq("id", order.store_id)
          .maybeSingle()
      : { data: null };
    const words = buyerNotice(kind, store?.brand_name?.trim() || "the seller", orderRef(orderId));
    await notice(order.buyer_id, { ...words, url: `/order/${orderId}` });
  } catch (err) {
    console.error("buyer notice failed", orderId, kind, err);
  }
}

/** The seller's payout account was just changed, by whoever is signed in. */
export async function tellBankChanged(
  ownerId: string,
  change: { storeName: string | null; bankName: string; masked: string; holdHours: number },
): Promise<void> {
  await notice(ownerId, {
    title: "Your payout bank account was changed",
    body: `Payouts${change.storeName ? ` for ${change.storeName}` : ""} now go to ${change.bankName} ${change.masked}. If this was you, there's nothing to do: payouts to it start after ${change.holdHours} hours. If it wasn't, change your password and message us here right away.`,
    url: "/store/finance",
  });
}

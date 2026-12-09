import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { decryptField, fieldContext } from "@/lib/field-encryption.server";
import {
  bankCodeFor,
  createTransferRecipient,
  initiateTransfer,
  paystackConfigured,
} from "@/lib/paystack.server";
import { sellerPayoutKobo } from "@/lib/self-delivery";

// Oakmonte holds every payment until delivery is confirmed. Then, and only
// then, the seller's share is written to payout_ledger and sent by Paystack
// transfer. The ledger row's id is the transfer reference, so a retry can
// never pay twice; the outcome arrives on the Paystack webhook
// (transfer.success / failed / reversed -> settleTransfer).

const REF_PREFIX = "payout-";

/** Call once per order, from whoever confirmed the delivery -- and only after
 *  winning the status change to "delivered", so two confirmations can't both
 *  get here. Never throws: a payout that can't go out stays owed, with a note
 *  saying why, for someone to settle by hand. */
export async function payOutOrder(orderId: string): Promise<void> {
  try {
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id, store_id, items_total_kobo, delivery_fee_kobo, delivery_method, status")
      .eq("id", orderId)
      .maybeSingle();
    if (!order || order.status !== "delivered") return;
    // An order outlives a deleted store (account_deletion_keeps_orders): with
    // no store there is no one to pay.
    const storeId = order.store_id;
    if (!storeId) {
      console.error("payout: order's store is gone; nothing to pay", orderId);
      return;
    }
    // The seller's own-delivery part of a mixed order (product-delivery.ts).
    // The ledger row is written once,
    // so a read that fails is retried; if it still fails, the row is held
    // with a note for someone to settle by hand rather than paid short.
    let sellerPart: { seller_delivery_kobo?: number } | null = null;
    let feeUnread = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data, error } = await supabaseAdmin
        .from("orders")
        .select("seller_delivery_kobo")
        .eq("id", orderId)
        .maybeSingle();
      if (!error) {
        sellerPart = data;
        break;
      }
      if (attempt === 2) {
        console.error("payout: couldn't read seller_delivery_kobo", orderId, error);
        feeUnread = true;
      }
    }

    const { data: existing } = await supabaseAdmin
      .from("payout_ledger")
      .select("id")
      .eq("order_id", orderId)
      .eq("kind", "seller")
      .maybeSingle();
    if (existing) return;

    const { data: row, error } = await supabaseAdmin
      .from("payout_ledger")
      .insert({
        order_id: orderId,
        kind: "seller",
        store_id: storeId,
        // The seller's share (see sellerPayoutKobo): the delivery fee is
        // theirs too when they delivered it themselves.
        amount_kobo: sellerPayoutKobo({
          itemsKobo: order.items_total_kobo,
          deliveryKobo: order.delivery_fee_kobo,
          deliveryMethod: order.delivery_method,
          sellerDeliveryKobo: sellerPart?.seller_delivery_kobo,
        }),
        status: "owed",
      })
      .select("id, amount_kobo")
      .single();
    if (error || !row) {
      // Another release got there first: the unique index
      // (20261209090000_one_seller_payout_per_order.sql) makes the row the
      // claim, so only one transfer ever goes out for an order.
      if (error?.code === "23505") return;
      console.error("payout: ledger insert failed", orderId, error);
      return;
    }

    const note = async (text: string) => {
      await supabaseAdmin.from("payout_ledger").update({ note: text }).eq("id", row.id);
    };

    if (feeUnread) {
      return await note("Couldn't read the seller's own delivery fee; check the order and settle");
    }
    if (row.amount_kobo === 0) return await note("Nothing to pay");
    if (!paystackConfigured()) return await note("Paystack not configured");

    const { data: account } = await supabaseAdmin
      .from("store_payout_accounts")
      .select("bank_name, account_number, account_name, status")
      .eq("store_id", storeId)
      .maybeSingle();
    if (!account) return await note("Seller has no bank account");
    if (account.status !== "verified" || !account.account_name) {
      return await note("Seller's bank account isn't verified");
    }
    const bankCode = await bankCodeFor(account.bank_name);
    if (!bankCode) return await note(`Unknown bank: ${account.bank_name}`);

    const accountNumber = await decryptField(
      account.account_number,
      fieldContext.payoutAccountNumber(storeId),
    );
    const recipient = await createTransferRecipient({
      name: account.account_name,
      accountNumber,
      bankCode,
    });
    const transfer = await initiateTransfer({
      amountKobo: row.amount_kobo,
      recipient,
      reference: REF_PREFIX + row.id,
      reason: `Oakmonte order ${orderId.slice(0, 8)}`,
    });
    await note(`Transfer ${transfer.status} (${transfer.transferCode})`);
  } catch (err) {
    console.error("payout failed", orderId, err);
    await supabaseAdmin
      .from("payout_ledger")
      .update({ note: `Transfer didn't start: ${err instanceof Error ? err.message : err}` })
      .eq("order_id", orderId)
      .eq("kind", "seller")
      .eq("status", "owed");
  }
}

/** From the Paystack webhook. Ignores transfers that aren't payouts. */
export async function settleTransfer(event: string, reference: string): Promise<void> {
  if (!reference.startsWith(REF_PREFIX)) return;
  const id = reference.slice(REF_PREFIX.length);
  if (event === "transfer.success") {
    await supabaseAdmin
      .from("payout_ledger")
      .update({ status: "paid", paid_at: new Date().toISOString(), note: "Paid" })
      .eq("id", id)
      .eq("status", "owed");
  } else {
    // Failed or reversed: still owed. A retry needs a new reference (this one
    // is spent), so it's left for a person to look at.
    await supabaseAdmin
      .from("payout_ledger")
      .update({ note: `Transfer ${event.replace("transfer.", "")}; needs a manual retry` })
      .eq("id", id)
      .eq("status", "owed");
  }
}

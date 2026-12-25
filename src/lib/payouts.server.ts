import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import { decryptField, fieldContext } from "@/lib/field-encryption.server";
import {
  bankCodeFor,
  createTransferRecipient,
  initiateTransfer,
  lookupTransfer,
  paystackConfigured,
} from "@/lib/paystack.server";
import { awardReferral, returnCredit, spendCredit } from "@/lib/referrals.server";
import { sellerPayoutKobo } from "@/lib/self-delivery";
import { proveOrderPaid } from "@/lib/payment-proof.server";
import { BANK_HOLD_NOTE, bankHoldUntil } from "@/lib/payout-hold";
import {
  MAX_TRANSFER_ATTEMPTS,
  openDispute,
  parsePayoutReference,
  payoutReference,
  planTransferRetry,
  transferSpent,
  type TransferLookup,
} from "@/lib/disputes";

// Oakmonte holds every payment until delivery is confirmed. Then, and only
// then, and only once Paystack itself confirms the buyer's money is there
// (payment-proof.server.ts), the seller's share is written to payout_ledger and sent by Paystack
// transfer. The ledger row's id is the transfer reference (payoutReference;
// a staff retry after a failed transfer adds "-r<n>"), so a retry can never
// pay twice; the outcome arrives on the Paystack webhook
// (transfer.success / failed / reversed -> settleTransfer).
//
// One seller row per order, and never alongside a refund. Nothing in the
// database enforces either, so payOutOrder checks after writing its row: if
// another seller row for the order exists, or the order is no longer
// "delivered" (a staff refund claimed it, disputes.server.ts), it deletes its
// own row before any transfer starts. The refund does the mirror image --
// claims the order, then looks for a ledger row -- so of two racing, at least
// one sees the other and backs off; at worst both do, and no money moves.

// A payout that never gets as far as its ledger row isn't lost: a delivered
// order with no row is tried again by the daily cron and listed in
// /staff/disputes (loadUnpaidDeliveries, delivery-release.server.ts).

const FEE_UNREAD = "Couldn't read the seller's own delivery fee";

type LedgerRow = { id: string; order_id: string; store_id: string | null; amount_kobo: number };

/** Notes only an unpaid row: a late write mustn't bury the webhook's "Paid". */
async function noteOwed(id: string, text: string) {
  await supabaseAdmin
    .from("payout_ledger")
    .update({ note: text })
    .eq("id", id)
    .eq("status", "owed");
}

/** Sends the row's transfer under `reference`. Never throws; leaves a note
 *  saying what happened and returns it. */
async function sendTransfer(row: LedgerRow, reference: string): Promise<string> {
  const done = async (text: string) => {
    await noteOwed(row.id, text);
    return text;
  };
  try {
    if (row.amount_kobo === 0) return await done("Nothing to pay");
    if (!paystackConfigured()) return await done("Paystack not configured");
    const storeId = row.store_id;
    if (!storeId) return await done("The store is gone; nobody to pay");

    const { data: account } = await supabaseAdmin
      .from("store_payout_accounts")
      .select("bank_name, account_number, account_name, status, created_at, updated_at")
      .eq("store_id", storeId)
      .maybeSingle();
    if (!account) return await done("Seller has no bank account");
    const holdUntil = bankHoldUntil(account);
    if (holdUntil) {
      return await done(`${BANK_HOLD_NOTE}. It sends by itself after ${holdUntil}`);
    }
    if (account.status !== "verified" || !account.account_name) {
      return await done("Seller's bank account isn't verified");
    }
    const bankCode = await bankCodeFor(account.bank_name);
    if (!bankCode) return await done(`Unknown bank: ${account.bank_name}`);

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
      reference,
      reason: `Oakmonte order ${row.order_id.slice(0, 8)}`,
    });
    return await done(`Transfer ${transfer.status} (${transfer.transferCode})`);
  } catch (err) {
    console.error("payout failed", row.order_id, reference, err);
    return await done(`Transfer didn't start: ${err instanceof Error ? err.message : err}`);
  }
}

/** `started`: the order has its ledger row, ours or an earlier one. The
 *  transfer may still be waiting on something; the row's note says what. */
export type PayoutResult = { started: true } | { started: false; why: string };

/** Pays a delivered order's seller. Safe to call again and again: one ledger
 *  row per order is all there can be. Never throws: a payout that can't go out
 *  stays owed with a note saying why, or says so here when it couldn't even be
 *  written down. `unlessReported` is for a release nobody confirmed: it backs
 *  off if the buyer has reported a problem, checked after the row is claimed
 *  so that a report landing at the same moment counts. */
export async function payOutOrder(
  orderId: string,
  { unlessReported = false }: { unlessReported?: boolean } = {},
): Promise<PayoutResult> {
  const no = (why: string): PayoutResult => {
    console.error("payout not started", orderId, why);
    return { started: false, why };
  };
  try {
    const { data: order, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("id, store_id, items_total_kobo, delivery_fee_kobo, delivery_method, status")
      .eq("id", orderId)
      .maybeSingle();
    if (orderErr) return no("Couldn't read the order. Try again.");
    if (!order) return no("The order is gone.");
    if (order.status !== "delivered") return no(`The order is ${order.status}, not delivered.`);
    // An order outlives a deleted store (account_deletion_keeps_orders): with
    // no store there is no one to pay.
    const storeId = order.store_id;
    if (!storeId) return no("The store is gone; there's nobody to pay.");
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
      .limit(1);
    if (existing?.length) return { started: true };

    // The database saying "paid" isn't enough: the test site writes to the
    // same one. Paystack has to say the money is there, on this server's key.
    const proof = await proveOrderPaid(orderId);
    if (proof.state !== "ok") return no(proof.why);

    // Credit from inviting sellers pays Oakmonte's commission first. Spent
    // once per order however often this runs (spend_commission_credit).
    const credit = await spendCredit(orderId, order.items_total_kobo);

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
          commissionCreditKobo: credit,
        }),
        status: "owed",
      })
      .select("id, order_id, store_id, amount_kobo")
      .single();
    if (error || !row) {
      // Another release got there first: the unique index
      // (20261209090000_one_seller_payout_per_order.sql) makes the row the
      // claim, so only one transfer ever goes out for an order. The credit
      // stays spent: that row counted the same amount.
      if (error?.code === "23505") return { started: true };
      await returnCredit(orderId);
      console.error("payout: ledger insert failed", orderId, error);
      return no("Couldn't write the payout down. Try again.");
    }

    // With the row written, check nothing got here first (see the top).
    const claim = await confirmClaim(row.id, orderId, unlessReported);
    if (claim === "lost") {
      await supabaseAdmin.from("payout_ledger").delete().eq("id", row.id).eq("status", "owed");
      await returnCredit(orderId);
      return no("The order was reported, or settled another way, just now.");
    }
    if (claim === "unsure") {
      // Kept, so a refund racing this still sees it and backs off, but not
      // sent: it shows under Payouts owed in /staff for a person to retry.
      await noteOwed(row.id, "Couldn't confirm the order before paying; retry from /staff");
      return { started: true };
    }

    // Their sale is settled: whoever invited them earns theirs.
    await awardReferral(orderId);

    if (feeUnread) {
      await noteOwed(row.id, `${FEE_UNREAD}; check the order and settle`);
      return { started: true };
    }
    await sendTransfer(row, payoutReference(row.id));
    return { started: true };
  } catch (err) {
    console.error("payout failed", orderId, err);
    return { started: false, why: "Something went wrong. Try again." };
  }
}

/** Whether the buyer (or their bank) has a report open. Null when it couldn't
 *  be read, which no caller may take for "no". */
export async function reportOpen(orderId: string): Promise<boolean | null> {
  const { data, error } = await supabaseAdmin
    .from("order_events")
    .select("kind, note, created_at")
    .eq("order_id", orderId);
  if (error) return null;
  const events = (data ?? []).map((e) => ({ kind: e.kind, note: e.note, at: e.created_at }));
  return openDispute(events) !== null;
}

/** After inserting ledger row `rowId`: "ok" when the order is still delivered,
 *  this is its only seller row and (with `unlessReported`) nobody has reported
 *  it; "lost" when not; "unsure" when the reads keep failing. */
async function confirmClaim(
  rowId: string,
  orderId: string,
  unlessReported: boolean,
): Promise<"ok" | "lost" | "unsure"> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const [order, rows, reported] = await Promise.all([
      supabaseAdmin.from("orders").select("status").eq("id", orderId).maybeSingle(),
      supabaseAdmin.from("payout_ledger").select("id").eq("order_id", orderId).eq("kind", "seller"),
      unlessReported ? reportOpen(orderId) : Promise.resolve(false),
    ]);
    if (order.error || rows.error || reported === null) continue;
    const others = (rows.data ?? []).some((r) => r.id !== rowId);
    return order.data?.status === "delivered" && !others && !reported ? "ok" : "lost";
  }
  console.error("payout: couldn't confirm the claim", orderId);
  return "unsure";
}

/** From the Paystack webhook. Ignores transfers that aren't payouts. */
export async function settleTransfer(event: string, reference: string): Promise<void> {
  const parsed = parsePayoutReference(reference);
  if (!parsed) return;
  const id = parsed.ledgerId;
  if (event === "transfer.success") {
    await supabaseAdmin
      .from("payout_ledger")
      .update({ status: "paid", paid_at: new Date().toISOString(), note: "Paid" })
      .eq("id", id)
      .eq("status", "owed");
  } else {
    // A reversal can land after transfer.success: the money came back, so
    // the row goes back to owed (and onto /staff's owed list) instead of
    // saying Paid for a seller who wasn't.
    if (event === "transfer.reversed") {
      await supabaseAdmin
        .from("payout_ledger")
        .update({ status: "owed", paid_at: null })
        .eq("id", id)
        .eq("status", "paid");
    }
    // Failed or reversed: still owed. A retry needs a new reference (this one
    // is spent): retryOwedPayout, from /staff.
    await noteOwed(id, `Transfer ${event.replace("transfer.", "")}; needs a manual retry`);
  }
}

export type RetryResult =
  | { ok: true; outcome: "sent" | "already_paid"; note: string }
  | { ok: false; status: 404 | 409 | 502; error: string };

/** A staff retry of a seller payout that is still owed. Asks Paystack about
 *  every earlier attempt first (planTransferRetry) and only sends when each
 *  one is known to have failed, under a reference Paystack hasn't seen. Two
 *  staff tapping at once: the note is compare-and-set to a one-off claim
 *  first, so only one gets past it. */
export async function retryOwedPayout(ledgerId: string): Promise<RetryResult> {
  const { data: row, error } = await supabaseAdmin
    .from("payout_ledger")
    .select("id, order_id, store_id, amount_kobo, status, kind, note")
    .eq("id", ledgerId)
    .maybeSingle();
  if (error) return { ok: false, status: 502, error: "Couldn't read the payout. Try again." };
  if (!row || row.kind !== "seller") return { ok: false, status: 404, error: "Not found" };
  if (row.status !== "owed") {
    return { ok: false, status: 409, error: "This payout is already paid." };
  }
  if (row.amount_kobo <= 0) return { ok: false, status: 409, error: "There's nothing to pay." };
  if (row.note?.startsWith(FEE_UNREAD)) {
    // The amount may be short of the seller's own delivery fee: a person
    // works it out and pays by hand.
    return {
      ok: false,
      status: 409,
      error: "The amount may be wrong. Check the order and pay by hand.",
    };
  }
  if (!paystackConfigured()) {
    return { ok: false, status: 409, error: "Paystack isn't connected on this server." };
  }

  const { data: order } = await supabaseAdmin
    .from("orders")
    .select("status")
    .eq("id", row.order_id)
    .maybeSingle();
  if (order?.status !== "delivered") {
    return {
      ok: false,
      status: 409,
      error: `The order is ${order?.status ?? "gone"}, not delivered. Don't pay it from here.`,
    };
  }
  const reported = await reportOpen(row.order_id);
  if (reported !== false) {
    return {
      ok: false,
      status: reported === null ? 502 : 409,
      error:
        reported === null
          ? "Couldn't read the order's reports. Try again."
          : "There's an open report on this order. Settle that first.",
    };
  }
  const proof = await proveOrderPaid(row.order_id);
  if (proof.state !== "ok") {
    return { ok: false, status: proof.state === "none" ? 409 : 502, error: proof.why };
  }

  // A payout held before this ran (payOutOrder's "unsure") skipped it; once
  // credited it does nothing.
  await awardReferral(row.order_id);

  // Claim the row: only the request whose note still matches goes on.
  const claimNote = `Retry started ${new Date().toISOString()} #${crypto.randomUUID().slice(0, 8)}`;
  const base = supabaseAdmin
    .from("payout_ledger")
    .update({ note: claimNote })
    .eq("id", row.id)
    .eq("status", "owed");
  const { data: claimed } = await (
    row.note === null ? base.is("note", null) : base.eq("note", row.note)
  ).select("id");
  if (!claimed?.length) {
    return { ok: false, status: 409, error: "This payout just changed. Refresh and look again." };
  }

  const lookups: TransferLookup[] = [];
  try {
    for (let attempt = 1; attempt <= MAX_TRANSFER_ATTEMPTS; attempt++) {
      const found = await lookupTransfer(payoutReference(row.id, attempt));
      lookups.push(found);
      if (!found.found || !transferSpent(found.status)) break;
    }
  } catch {
    await noteOwed(row.id, row.note ?? "Couldn't check with Paystack");
    return { ok: false, status: 502, error: "Couldn't check with Paystack. Try again." };
  }

  const plan = planTransferRetry(row.id, lookups);
  if (plan.kind === "paid") {
    await supabaseAdmin
      .from("payout_ledger")
      .update({ status: "paid", paid_at: new Date().toISOString(), note: "Paid" })
      .eq("id", row.id)
      .eq("status", "owed");
    return { ok: true, outcome: "already_paid", note: "Paystack had already paid it" };
  }
  if (plan.kind === "wait") {
    await noteOwed(row.id, `Transfer ${plan.status} with Paystack (${plan.reference}); wait`);
    return {
      ok: false,
      status: 409,
      error: `A transfer is still ${plan.status} with Paystack. Wait for it to finish.`,
    };
  }
  if (plan.kind === "exhausted") {
    await noteOwed(row.id, `${MAX_TRANSFER_ATTEMPTS} transfers failed; pay by hand`);
    return {
      ok: false,
      status: 409,
      error: `${MAX_TRANSFER_ATTEMPTS} transfers have failed. Pay this one by hand.`,
    };
  }
  const note = await sendTransfer(row, plan.reference);
  if (note.startsWith(BANK_HOLD_NOTE)) return { ok: false, status: 409, error: note };
  return { ok: true, outcome: "sent", note };
}

/** The daily cron: payouts that waited out a changed bank account
 *  (payout-hold.ts) go out now. One still waiting just notes that again.
 *  Returns how many were sent. */
export async function sendHeldPayouts(): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from("payout_ledger")
    .select("id")
    .eq("kind", "seller")
    .eq("status", "owed")
    .like("note", `${BANK_HOLD_NOTE}%`)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) {
    console.error("sendHeldPayouts: lookup failed", error);
    return 0;
  }
  let sent = 0;
  for (const row of data ?? []) if ((await retryOwedPayout(row.id)).ok) sent++;
  return sent;
}

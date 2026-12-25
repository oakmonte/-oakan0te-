import { describe, expect, test } from "bun:test";
import {
  BANK_DISPUTE,
  MAX_TRANSFER_ATTEMPTS,
  disputeActions,
  openBankDispute,
  openDispute,
  parsePayoutReference,
  payoutReference,
  planTransferRetry,
  transferSpent,
} from "./disputes";

const ev = (kind: string, at: string, note: string | null = null) => ({ kind, at, note });

describe("openDispute", () => {
  test("a report with nothing after it is open, with the buyer's words", () => {
    const events = [
      ev("shipped", "2026-12-01T10:00:00Z"),
      ev("delivered", "2026-12-02T10:00:00Z"),
      ev("disputed", "2026-12-02T12:00:00Z", "Wrong size"),
    ];
    expect(openDispute(events)).toEqual({ note: "Wrong size", at: "2026-12-02T12:00:00Z" });
  });

  test("no report, nothing open", () => {
    expect(openDispute([ev("delivered", "2026-12-02T10:00:00Z")])).toBeNull();
  });

  test("each settlement kind after the report closes it", () => {
    for (const kind of ["released", "refund_started", "refund_manual", "cancelled", "declined"]) {
      const events = [
        ev("disputed", "2026-12-02T12:00:00Z", "x"),
        ev(kind, "2026-12-03T12:00:00Z"),
      ];
      expect(openDispute(events)).toBeNull();
    }
  });

  test("a settlement in the same instant counts as settling it", () => {
    const at = "2026-12-02T12:00:00Z";
    expect(openDispute([ev("disputed", at), ev("released", at)])).toBeNull();
  });

  test("a settlement from before the report doesn't close it", () => {
    const events = [
      ev("refund_manual", "2026-12-01T12:00:00Z"),
      ev("disputed", "2026-12-02T12:00:00Z"),
    ];
    expect(openDispute(events)).not.toBeNull();
  });

  test("non-settling events after the report leave it open", () => {
    const events = [
      ev("disputed", "2026-12-02T12:00:00Z"),
      ev("picked_up", "2026-12-03T12:00:00Z"),
    ];
    expect(openDispute(events)).not.toBeNull();
  });

  test("order of the input doesn't matter", () => {
    const events = [ev("released", "2026-12-03T12:00:00Z"), ev("disputed", "2026-12-02T12:00:00Z")];
    expect(openDispute(events)).toBeNull();
  });
});

describe("disputeActions", () => {
  test("an open report on a held, delivered order offers both", () => {
    expect(disputeActions({ status: "delivered", open: true, sellerPaid: false })).toEqual({
      release: true,
      refund: true,
      close: false,
      blocked: null,
    });
  });

  test("nothing once the seller's payout has a ledger row", () => {
    const a = disputeActions({ status: "delivered", open: true, sellerPaid: true });
    expect(a.release || a.refund).toBe(false);
    expect(a.blocked).toContain("payout");
  });

  test("nothing when the order moved on (cancelled, not delivered)", () => {
    const a = disputeActions({ status: "cancelled", open: true, sellerPaid: false });
    expect(a.release || a.refund).toBe(false);
    expect(a.blocked).toContain("cancelled");
  });

  test("nothing when already settled", () => {
    const a = disputeActions({ status: "delivered", open: false, sellerPaid: false });
    expect(a).toEqual({ release: false, refund: false, close: false, blocked: "Already settled." });
  });
});

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("payout references", () => {
  test("attempt 1 is the reference every payout has always used", () => {
    expect(payoutReference(ID)).toBe(`payout-${ID}`);
    expect(payoutReference(ID, 1)).toBe(`payout-${ID}`);
    expect(payoutReference(ID, 3)).toBe(`payout-${ID}-r3`);
  });

  test("round-trips", () => {
    for (const n of [1, 2, 7, MAX_TRANSFER_ATTEMPTS]) {
      expect(parsePayoutReference(payoutReference(ID, n))).toEqual({ ledgerId: ID, attempt: n });
    }
  });

  test("anything else isn't a payout", () => {
    expect(parsePayoutReference(`ord-${ID}`)).toBeNull();
    expect(parsePayoutReference("payout-not-a-uuid")).toBeNull();
    expect(parsePayoutReference(`payout-${ID}-r1`)).toBeNull();
    expect(parsePayoutReference(`payout-${ID}-x2`)).toBeNull();
    expect(parsePayoutReference(`payout-${ID}extra`)).toBeNull();
  });

  test("only failed, reversed and abandoned transfers are spent", () => {
    expect(transferSpent("failed")).toBe(true);
    expect(transferSpent("REVERSED")).toBe(true);
    expect(transferSpent("abandoned")).toBe(true);
    for (const s of ["success", "pending", "otp", "processing", "queued", "received", "blocked"]) {
      expect(transferSpent(s)).toBe(false);
    }
  });
});

describe("planTransferRetry", () => {
  const failed = { found: true as const, status: "failed" };
  const missing = { found: false as const };

  test("a transfer that never reached Paystack is sent under the original reference", () => {
    expect(planTransferRetry(ID, [missing])).toEqual({
      kind: "send",
      attempt: 1,
      reference: `payout-${ID}`,
    });
  });

  test("after a failed attempt, the next unused reference", () => {
    expect(planTransferRetry(ID, [failed, missing])).toEqual({
      kind: "send",
      attempt: 2,
      reference: `payout-${ID}-r2`,
    });
    expect(planTransferRetry(ID, [failed, { found: true, status: "reversed" }])).toMatchObject({
      kind: "send",
      attempt: 3,
    });
  });

  test("never sends while an attempt is in flight", () => {
    for (const status of ["pending", "otp", "processing", "queued", "received", "weird"]) {
      expect(planTransferRetry(ID, [failed, { found: true, status }])).toEqual({
        kind: "wait",
        reference: `payout-${ID}-r2`,
        status,
      });
    }
  });

  test("a paid attempt marks the row paid instead of paying again", () => {
    expect(planTransferRetry(ID, [failed, { found: true, status: "success" }])).toEqual({
      kind: "paid",
      reference: `payout-${ID}-r2`,
    });
  });

  test("stops after the last allowed attempt", () => {
    const all = Array.from({ length: MAX_TRANSFER_ATTEMPTS }, () => failed);
    expect(planTransferRetry(ID, all)).toEqual({ kind: "exhausted" });
    expect(planTransferRetry(ID, [...all, missing])).toEqual({ kind: "exhausted" });
  });
});

describe("orders reported or unconfirmed before delivery", () => {
  const both = { release: true, refund: true, close: false, blocked: null };
  test("staff may release or refund any order still on its way", () => {
    expect(disputeActions({ status: "shipped", open: true, sellerPaid: false })).toEqual(both);
    expect(
      disputeActions({ status: "shipped", open: false, sellerPaid: false, unconfirmed: true }),
    ).toEqual(both);
  });
  test("one back with the seller can only be refunded", () => {
    expect(disputeActions({ status: "paid", open: true, sellerPaid: false })).toMatchObject({
      release: false,
      refund: true,
    });
  });
  test("a report with no money left to move can be closed", () => {
    expect(disputeActions({ status: "delivered", open: true, sellerPaid: true }).close).toBe(true);
    expect(disputeActions({ status: "cancelled", open: true, sellerPaid: false }).close).toBe(true);
    expect(disputeActions({ status: "cancelled", open: false, sellerPaid: false }).close).toBe(
      false,
    );
  });
  test("the courier delivering it later doesn't settle the report; paying does", () => {
    const report = ev("disputed", "2026-12-02T12:00:00Z", "x");
    const delivered = ev("delivered", "2026-12-03T12:00:00Z");
    expect(openDispute([report, delivered])).not.toBeNull();
    expect(openDispute([report, delivered, ev("released", "2026-12-03T13:00:00Z")])).toBeNull();
  });
});

describe("openBankDispute", () => {
  const bank = ev("disputed", "2026-12-02T12:00:00Z", `${BANK_DISPUTE} #1 opened: x`);
  test("only the bank's own, and only until staff settle it", () => {
    expect(openBankDispute([ev("disputed", "2026-12-02T12:00:00Z", "Wrong size")])).toBe(false);
    expect(openBankDispute([bank])).toBe(true);
    expect(openBankDispute([bank, ev("disputed", "2026-12-04T12:00:00Z", "Late")])).toBe(true);
    expect(openBankDispute([bank, ev("released", "2026-12-04T12:00:00Z")])).toBe(false);
  });
});

import { beforeEach, describe, expect, test } from "bun:test";
import {
  commissionFreeSalesKobo,
  inviteUrl,
  REFERRAL_CREDIT_KOBO,
  rememberedInviter,
  rememberInviter,
} from "./referrals";
import { commissionKobo, sellerPayoutKobo } from "./self-delivery";

const order = { itemsKobo: 1_000_000, deliveryKobo: 0, deliveryMethod: "courier" };

describe("commission credit", () => {
  test("one invite makes ₦50,000 of sales commission-free", () => {
    expect(commissionFreeSalesKobo(REFERRAL_CREDIT_KOBO)).toBe(5_000_000);
    expect(commissionKobo(5_000_000)).toBe(REFERRAL_CREDIT_KOBO);
  });
  test("full credit gives back the 3%, never Paystack's 1.5%", () => {
    const plain = sellerPayoutKobo(order);
    expect(plain).toBe(955_000);
    const credit = commissionKobo(order.itemsKobo);
    expect(sellerPayoutKobo({ ...order, commissionCreditKobo: credit })).toBe(985_000);
  });
  test("no credit changes nothing", () => {
    expect(sellerPayoutKobo({ ...order, commissionCreditKobo: null })).toBe(955_000);
  });
});

describe("who invited this visitor", () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    };
  });
  test("kept through sign-up, forgotten after two months", () => {
    expect(rememberedInviter()).toBeNull();
    rememberInviter("firststore");
    expect(rememberedInviter()).toBe("firststore");
    expect(rememberedInviter(Date.now() + 61 * 24 * 60 * 60 * 1000)).toBeNull();
  });
});

test("the link is always the main site", () => {
  expect(inviteUrl("firststore")).toBe("https://oakmonte.store/invite/firststore");
});

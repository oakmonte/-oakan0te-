import { describe, expect, test } from "bun:test";
import {
  DEFAULT_DELIVERY,
  deliveryColumns,
  deliveryFormFrom,
  deliveryFormProblem,
  deliveryZone,
  feeKoboFromText,
  selfDeliveryFee,
} from "./product-delivery";

describe("deliveryZone", () => {
  const lagos = { state: "Lagos", country: "Nigeria" };
  test("same state", () => {
    expect(deliveryZone(lagos, { state: "Lagos State", country: "NG" })).toBe("within_state");
  });
  test("Abuja and FCT are one place", () => {
    expect(
      deliveryZone({ state: "FCT", country: "Nigeria" }, { state: "Abuja", country: "Nigeria" }),
    ).toBe("within_state");
  });
  test("another state", () => {
    expect(deliveryZone(lagos, { state: "Oyo", country: "Nigeria" })).toBe("state_to_state");
  });
  test("an unknown state is never within", () => {
    expect(deliveryZone(lagos, { state: "", country: "Nigeria" })).toBe("state_to_state");
    expect(deliveryZone({ country: "Nigeria" }, lagos)).toBe("state_to_state");
  });
  test("another country", () => {
    expect(deliveryZone(lagos, { state: "Greater Accra", country: "Ghana" })).toBe(
      "country_to_country",
    );
  });
  test("an unknown country is priced as another country", () => {
    expect(deliveryZone(lagos, { state: "Lagos" })).toBe("country_to_country");
  });
});

describe("selfDeliveryFee", () => {
  const fees = (w: number | null, s: number | null, c: number | null) => ({
    within_state: w,
    state_to_state: s,
    country_to_country: c,
  });
  test("one trip: the highest fee, not the sum", () => {
    const r = selfDeliveryFee(
      [
        { title: "Shirt", fees: fees(150000, 300000, null) },
        { title: "Cap", fees: fees(100000, 500000, null) },
      ],
      "state_to_state",
    );
    expect(r).toEqual({ ok: true, kobo: 500000 });
  });
  test("a blank fee means not delivered there", () => {
    const r = selfDeliveryFee(
      [{ title: "Shirt", fees: fees(150000, null, null) }],
      "state_to_state",
    );
    expect(r.ok).toBe(false);
  });
  test("free delivery is allowed", () => {
    expect(selfDeliveryFee([{ title: "Shirt", fees: fees(0, 0, 0) }], "within_state")).toEqual({
      ok: true,
      kobo: 0,
    });
  });
});

describe("the form", () => {
  test("fee text", () => {
    expect(feeKoboFromText("")).toBeNull();
    expect(feeKoboFromText("₦1,500")).toBe(150000);
    expect(Number.isNaN(feeKoboFromText("abc"))).toBe(true);
    expect(Number.isNaN(feeKoboFromText("-5"))).toBe(true);
  });
  test("self needs at least one valid fee", () => {
    expect(deliveryFormProblem(DEFAULT_DELIVERY)).toBeNull();
    expect(deliveryFormProblem({ ...DEFAULT_DELIVERY, mode: "self" })).not.toBeNull();
    expect(
      deliveryFormProblem({ ...DEFAULT_DELIVERY, mode: "self", within_state: "2000" }),
    ).toBeNull();
    expect(
      deliveryFormProblem({ ...DEFAULT_DELIVERY, mode: "self", within_state: "2k" }),
    ).not.toBeNull();
  });
  test("automatic keeps no fees; a round trip keeps self fees", () => {
    const form = {
      mode: "self" as const,
      within_state: "2000",
      state_to_state: "",
      country_to_country: "50000",
    };
    const cols = deliveryColumns(form);
    expect(cols.self_delivery_within_state_kobo).toBe(200000);
    expect(cols.self_delivery_state_to_state_kobo).toBeNull();
    expect(deliveryFormFrom(cols)).toEqual(form);
    expect(
      deliveryColumns({ ...form, mode: "automatic" }).self_delivery_within_state_kobo,
    ).toBeNull();
  });
});

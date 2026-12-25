import { describe, expect, test } from "bun:test";
import {
  addressKey,
  addressRequest,
  missingFields,
  parseDraft,
  totalWentUp,
  type CheckoutForm,
} from "./checkout-form";

const FULL: CheckoutForm = {
  name: "Ada Obi",
  email: "",
  phone: "0803 123 4567",
  phoneCountry: "NG",
  addressLine: "12 Allen Avenue",
  addressLine2: "",
  country: "Nigeria",
  countryCode: "NG",
  stateName: "Lagos",
  city: "Ikeja",
  postalCode: "",
  coords: null,
};

describe("missingFields", () => {
  test("a complete form is missing nothing, without an email or postcode", () => {
    expect(missingFields(FULL, false)).toEqual([]);
  });

  test("an empty form lists them top to bottom", () => {
    const empty = { ...FULL, name: "", phone: "", addressLine: "", stateName: "", city: "" };
    expect(missingFields(empty, false)).toEqual(["name", "phone", "address", "state", "city"]);
  });

  test("one name, or one word of address, isn't enough", () => {
    expect(missingFields({ ...FULL, name: "Ada" }, false)).toEqual(["name"]);
    expect(missingFields({ ...FULL, addressLine: "Lekki" }, false)).toEqual(["address"]);
  });

  test("a typed email must be one, unless the account's is used", () => {
    expect(missingFields({ ...FULL, email: "ada@" }, false)).toEqual(["email"]);
    expect(missingFields({ ...FULL, email: "ada@" }, true)).toEqual([]);
  });
});

describe("addressKey", () => {
  test("spaces around a value don't ask the courier again", () => {
    expect(addressKey({ ...FULL, city: " Ikeja " })).toBe(addressKey(FULL));
  });

  test("a new phone number does: the courier's record holds it", () => {
    expect(addressKey({ ...FULL, phone: "0803 123 4568" })).not.toBe(addressKey(FULL));
  });

  test("the phone goes out in full, and the state is in the address", () => {
    const r = addressRequest(FULL);
    expect(r.phone).toBe("+2348031234567");
    expect(r.address).toBe("12 Allen Avenue, Ikeja, Lagos, Nigeria");
  });
});

describe("parseDraft", () => {
  test("round trip", () => {
    const form = { ...FULL, coords: { lat: 6.6, lng: 3.35 } };
    expect(parseDraft(JSON.stringify(form))).toEqual({
      name: "Ada Obi",
      phone: "0803 123 4567",
      phoneCountry: "NG",
      addressLine: "12 Allen Avenue",
      country: "Nigeria",
      countryCode: "NG",
      stateName: "Lagos",
      city: "Ikeja",
      coords: { lat: 6.6, lng: 3.35 },
    });
  });

  test("anything else in storage is ignored", () => {
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft("not json")).toBeNull();
    expect(parseDraft('"text"')).toBeNull();
    expect(parseDraft('{"name":5,"coords":{"lat":"x"}}')).toBeNull();
  });
});

describe("totalWentUp", () => {
  test("dearer stops, cheaper and rounding don't", () => {
    expect(totalWentUp(1_000_000, 1_050_000)).toBe(true);
    expect(totalWentUp(1_000_000, 950_000)).toBe(false);
    expect(totalWentUp(1_000_000, 1_000_050)).toBe(false);
  });
  test("a page that never said its total isn't stopped", () => {
    expect(totalWentUp(undefined, 5)).toBe(false);
    expect(totalWentUp("12", 5000)).toBe(false);
  });
});

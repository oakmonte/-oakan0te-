import { describe, expect, test } from "bun:test";
import { locationFeesProblem, pickupPlaces } from "./product-delivery";
import { addressNames } from "./address-place.server";
import { locationColumns, type StoreLocationValues } from "./store-location";

const loc = (id: string, courier_off: boolean, within: number | null = null) => ({
  id,
  address_line: "1 Road",
  courier_off,
  self_delivery_within_state_kobo: within,
  self_delivery_state_to_state_kobo: null,
  self_delivery_country_to_country_kobo: null,
});

describe("pickupPlaces", () => {
  test("a normal store: couriers and the seller both start at the first location", () => {
    const [x, y] = [loc("x", false), loc("y", false)];
    expect(pickupPlaces([x, y])).toEqual({ courier: x, home: x });
  });
  test("couriers skip a place they can't find and use the next", () => {
    const [x, y] = [loc("x", true), loc("y", false)];
    expect(pickupPlaces([x, y])).toEqual({ courier: y, home: x });
  });
  test("nowhere couriers can find: automatic delivery is off, priced from the one with prices", () => {
    const [x, y] = [loc("x", true), loc("y", true, 150_000)];
    expect(pickupPlaces([x, y])).toEqual({ courier: null, home: y });
  });
  test("a location with no address isn't a pickup place", () => {
    expect(pickupPlaces([{ ...loc("x", false), address_line: null }])).toEqual({
      courier: null,
      home: null,
    });
  });
});

test("a location without couriers needs at least one price", () => {
  const none = { within_state: "", state_to_state: "", country_to_country: "" };
  expect(locationFeesProblem(none)).toBe("Set at least one delivery fee.");
  expect(locationFeesProblem({ ...none, within_state: "1,500" })).toBeNull();
});

test("prices are only kept on a location couriers can't find", () => {
  const v = {
    name: "Shop",
    addressLine: "1 Road",
    fees: { within_state: 150_000, state_to_state: null, country_to_country: null },
    courierOff: true,
  } as StoreLocationValues;
  expect(locationColumns("s", v).self_delivery_within_state_kobo).toBe(150_000);
  expect(locationColumns("s", { ...v, courierOff: false })).toMatchObject({
    courier_off: false,
    self_delivery_within_state_kobo: null,
  });
});

describe("addressNames: the state a fee is priced on is in the address", () => {
  test("found whatever the case or punctuation", () => {
    expect(addressNames("Behind the mosque, Ajegunle, OYO, Nigeria", "Oyo")).toBe(true);
    expect(addressNames("5 Rd, Uyo, Akwa-Ibom, Nigeria", "Akwa Ibom")).toBe(true);
  });
  test("another state, part of a word, or nothing", () => {
    expect(addressNames("5 Rd, Kano, Nigeria", "Lagos")).toBe(false);
    expect(addressNames("5 Edotown Rd, Kano", "Edo")).toBe(false);
    expect(addressNames("5 Rd", " ")).toBe(false);
  });
});

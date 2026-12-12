import { describe, expect, test } from "bun:test";
import { callablePhone, courierContactFrom } from "./courier-contact";

describe("callablePhone", () => {
  test("keeps real numbers", () => {
    expect(callablePhone("+2348031234567")).toBe("+2348031234567");
    expect(callablePhone("0803 123 4567")).toBe("0803 123 4567");
  });
  test("drops sandbox zeros, blanks and junk", () => {
    expect(callablePhone("+2340000000000")).toBeNull();
    expect(callablePhone("00000000")).toBeNull();
    expect(callablePhone("")).toBeNull();
    expect(callablePhone(null)).toBeNull();
    expect(callablePhone("123")).toBeNull();
  });
});

describe("courierContactFrom", () => {
  test("sandbox record (no rider, zero phone) gives nothing", () => {
    const rec = [
      { courier: { name: "Bubble Express", phone: "+2340000000000", rider_info: null } },
    ];
    expect(courierContactFrom(rec)).toBeNull();
  });
  test("courier line only, before a rider is assigned", () => {
    const rec = [{ courier: { phone: "+2349012345678", rider_info: null } }];
    expect(courierContactFrom(rec)).toEqual({
      riderName: null,
      riderPhone: null,
      courierPhone: "+2349012345678",
    });
  });
  test("rider with name and phone", () => {
    const rec = {
      courier: {
        phone: "+2349012345678",
        rider_info: { name: "Tunde A.", phone_number: "08031112222" },
      },
    };
    expect(courierContactFrom(rec)).toEqual({
      riderName: "Tunde A.",
      riderPhone: "08031112222",
      courierPhone: "+2349012345678",
    });
  });
  test("rider name from first/last; no name without a phone", () => {
    expect(
      courierContactFrom({
        courier: { rider_info: { first_name: "Ada", last_name: "Obi", phone: "08030000001" } },
      })?.riderName,
    ).toBe("Ada Obi");
    expect(
      courierContactFrom({ courier: { phone: "09012345678", rider_info: { name: "Ada" } } }),
    ).toEqual({ riderName: null, riderPhone: null, courierPhone: "09012345678" });
  });
  test("odd shapes don't throw", () => {
    expect(courierContactFrom(null)).toBeNull();
    expect(courierContactFrom([])).toBeNull();
    expect(courierContactFrom({ courier: "x" })).toBeNull();
  });
});

import { describe, expect, test } from "bun:test";
import { resolveActiveStore } from "./active-store";

const a = { id: "a" };
const b = { id: "b" };

describe("resolveActiveStore", () => {
  test("never picked: the oldest", () => {
    expect(resolveActiveStore([a, b], null, true).store).toBe(a);
  });
  test("the picked one", () => {
    expect(resolveActiveStore([a, b], "b", false)).toEqual({
      store: b,
      pending: false,
      stale: false,
    });
  });
  test("picked but missing from a remembered list: wait, never show the other one", () => {
    expect(resolveActiveStore([a], "b", false)).toEqual({
      store: null,
      pending: true,
      stale: false,
    });
  });
  test("picked but really gone: the oldest, and the pick is dropped", () => {
    expect(resolveActiveStore([a], "b", true)).toEqual({ store: a, pending: false, stale: true });
  });
  test("no stores at all", () => {
    expect(resolveActiveStore([], null, true).store).toBeNull();
  });
});

import { describe, expect, test } from "bun:test";
import { lockFrom } from "./drop-lock";

const now = new Date("2026-12-11T10:00:00Z");

describe("lockFrom", () => {
  test("no drops, no lock", () => {
    expect(lockFrom([], now)).toBeNull();
  });

  test("a drop still to start locks", () => {
    expect(lockFrom([{ title: "Aura", starts_at: "2026-12-11T11:00:00Z" }], now)).toEqual({
      dropTitle: "Aura",
      startsAt: "2026-12-11T11:00:00Z",
    });
  });

  test("a started drop, or one with no start time, doesn't", () => {
    expect(lockFrom([{ title: "Old", starts_at: "2026-12-11T09:00:00Z" }], now)).toBeNull();
    expect(lockFrom([{ title: "Now", starts_at: "2026-12-11T10:00:00Z" }], now)).toBeNull();
    expect(lockFrom([{ title: "Untimed", starts_at: null }, null], now)).toBeNull();
  });

  test("in two upcoming drops, the later start wins", () => {
    const lock = lockFrom(
      [
        { title: "Soon", starts_at: "2026-12-11T11:00:00Z" },
        { title: "Later", starts_at: "2026-12-12T11:00:00Z" },
        { title: "Past", starts_at: "2026-12-10T11:00:00Z" },
      ],
      now,
    );
    expect(lock?.dropTitle).toBe("Later");
  });
});

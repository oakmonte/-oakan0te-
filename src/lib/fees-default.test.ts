import { describe, expect, test } from "bun:test";
import { latestFeesChoice, parseFeesChoice } from "./fees-default";

describe("latestFeesChoice", () => {
  test("on for a store that never chose", () => {
    expect(latestFeesChoice(null, null)).toBe(true);
  });
  test("one answer is the answer", () => {
    expect(latestFeesChoice({ on: false, at: 1 }, null)).toBe(false);
    expect(latestFeesChoice(null, { on: false, at: 1 })).toBe(false);
  });
  test("the newer choice wins, either way round", () => {
    expect(latestFeesChoice({ on: false, at: 2 }, { on: true, at: 1 })).toBe(false);
    expect(latestFeesChoice({ on: false, at: 1 }, { on: true, at: 2 })).toBe(true);
    expect(latestFeesChoice({ on: true, at: 2 }, { on: false, at: 1 })).toBe(true);
  });
});

test("parseFeesChoice ignores anything it didn't write", () => {
  expect(parseFeesChoice('{"on":false,"at":5}')).toEqual({ on: false, at: 5 });
  for (const raw of [null, "", "false", "{}", '{"on":"no","at":5}', "{broken"])
    expect(parseFeesChoice(raw)).toBeNull();
});

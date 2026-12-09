import { expect, test } from "bun:test";
import { historyReducer, type HistoryState } from "./project";
import type { StudioProject } from "./types";

const base: StudioProject = {
  clips: [],
  audio: [],
  layers: [],
  pins: [],
  aspectId: "9:16",
  fitMode: "fill",
  coverTime: 0,
  masterMuted: false,
};

const start = (): HistoryState => ({ past: [], present: base, future: [], grouping: false });

test("a panel's X puts the opening project back as one undo step", () => {
  let state = start();
  state = historyReducer(state, { type: "do", action: { type: "setAspect", aspectId: "1:1" } });
  state = historyReducer(state, { type: "do", action: { type: "setFitMode", fitMode: "fit" } });
  const edited = state.present;
  state = historyReducer(state, { type: "restore", project: base });
  expect(state.present).toBe(base);
  // Undo brings the discarded edits back, in case X was a mis-tap.
  state = historyReducer(state, { type: "undo" });
  expect(state.present).toBe(edited);
});

test("X with nothing changed leaves no undo step and ends a drag group", () => {
  let state = historyReducer(start(), { type: "beginGroup" });
  const pastBefore = state.past.length;
  state = historyReducer(state, { type: "restore", project: base });
  expect(state.past.length).toBe(pastBefore);
  expect(state.grouping).toBe(false);
});

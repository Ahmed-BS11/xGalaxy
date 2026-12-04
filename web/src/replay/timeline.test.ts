import { describe, expect, it } from "vitest";
import type { FreezePlayer, ReplayStep } from "../bundle/types";
import {
  activeStep,
  advance,
  ballPosition,
  buildSchedule,
  easeInOut,
  freezeOpacity,
  freezePlayers,
  stepEnd,
  stepProgress,
} from "./timeline";

const OPTS = { chainEnd: 0.8, minStepS: 0.5, maxStepS: 3, shotStepS: 1 };

function step(type: ReplayStep["type"], t: number, x0: number, y0: number, x1: number, y1: number): ReplayStep {
  return {
    type, player: null, x0, y0, x1, y1, t,
    pass_type: null, pass_height: null, cross: false, through_ball: false, cut_back: false, under_pressure: false,
  };
}

const CHAIN = [
  step("Pass", -10, 50, 40, 70, 30),
  step("Carry", -9.9, 70, 30, 90, 30),
  step("Dribble", -8, 90, 30, 92, 31),
  step("Shot", 0, 100, 40, 118, 50),
];
const SHOT_END = { x: 120, y: 38, z: 0.4 };

describe("buildSchedule", () => {
  it("covers [0, chainEnd] with contiguous windows in chain order", () => {
    const s = buildSchedule(CHAIN, OPTS);
    expect(s.windows).toHaveLength(4);
    expect(s.windows[0]!.start).toBe(0);
    expect(s.windows.at(-1)!.end).toBeCloseTo(OPTS.chainEnd);
    for (let i = 1; i < s.windows.length; i++) expect(s.windows[i]!.start).toBeCloseTo(s.windows[i - 1]!.end);
  });

  it("clamps real gaps between min and max step lengths", () => {
    const s = buildSchedule(CHAIN, OPTS);
    const len = s.windows.map((w) => w.end - w.start);
    // gaps 0.1 -> 0.5 (min), 1.9, 8 -> 3 (max), shot 1; total 6.4
    const unit = OPTS.chainEnd / 6.4;
    expect(len[0]).toBeCloseTo(0.5 * unit);
    expect(len[1]).toBeCloseTo(1.9 * unit);
    expect(len[2]).toBeCloseTo(3 * unit);
    expect(len[3]).toBeCloseTo(1 * unit);
  });

  it("handles an empty chain and a lone shot", () => {
    expect(buildSchedule([], OPTS).windows).toEqual([]);
    const lone = buildSchedule([step("Shot", 0, 108, 40, 120, 40)], OPTS);
    expect(lone.windows).toEqual([{ start: 0, end: OPTS.chainEnd }]);
  });
});

describe("progress", () => {
  it("is 0 before, 1 after and linear inside a window", () => {
    const w = { start: 0.2, end: 0.4 };
    expect(stepProgress(w, 0.1)).toBe(0);
    expect(stepProgress(w, 0.3)).toBeCloseTo(0.5);
    expect(stepProgress(w, 0.9)).toBe(1);
    expect(stepProgress({ start: 0.5, end: 0.5 }, 0.5)).toBe(1);
  });

  it("fades the freeze frame in after the chain", () => {
    expect(freezeOpacity(0.5, 0.8)).toBe(0);
    expect(freezeOpacity(0.9, 0.8)).toBeCloseTo(0.5);
    expect(freezeOpacity(1, 0.8)).toBe(1);
  });

  it("eases monotonically from 0 to 1", () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5);
    expect(easeInOut(0.25)).toBeLessThan(easeInOut(0.75));
  });

  it("finds the active step", () => {
    const s = buildSchedule(CHAIN, OPTS);
    expect(activeStep(s, 0)).toBe(0);
    expect(activeStep(s, s.windows[2]!.start + 1e-6)).toBe(2);
    expect(activeStep(s, 1)).toBe(3);
  });
});

describe("geometry", () => {
  it("ends the goal shot at shot_end and a dribble where it started", () => {
    expect(stepEnd(CHAIN, 3, SHOT_END)).toEqual({ x: 120, y: 38 });
    expect(stepEnd(CHAIN, 2, SHOT_END)).toEqual({ x: 90, y: 30 });
    expect(stepEnd(CHAIN, 0, SHOT_END)).toEqual({ x: 70, y: 30 });
  });

  it("an earlier shot is an attempt that ends at its own x1, y1", () => {
    const chain = [step("Shot", -3, 105, 35, 115, 10), step("Shot", 0, 110, 40, 118, 39)];
    expect(stepEnd(chain, 0, SHOT_END)).toEqual({ x: 115, y: 10 });
    expect(stepEnd(chain, 1, SHOT_END)).toEqual({ x: 120, y: 38 });
  });

  it("moves the ball from the first step's start into the goal", () => {
    const s = buildSchedule(CHAIN, OPTS);
    expect(ballPosition(CHAIN, s, 0, SHOT_END)).toEqual({ x: 50, y: 40 });
    expect(ballPosition(CHAIN, s, 1, SHOT_END)).toEqual({ x: 120, y: 38 });
    expect(ballPosition([], buildSchedule([], OPTS), 0.5, SHOT_END)).toBeNull();
  });
});

describe("freezePlayers", () => {
  const p = (source: FreezePlayer["source"], x: number): FreezePlayer => ({
    source, player: null, teammate: true, keeper: false, actor: false, x, y: 40,
  });
  it("prefers the 360 frame when present", () => {
    expect(freezePlayers([p("shot", 1), p("360", 2)]).map((q) => q.x)).toEqual([2]);
    expect(freezePlayers([p("shot", 1)]).map((q) => q.x)).toEqual([1]);
    expect(freezePlayers([])).toEqual([]);
  });
});

describe("advance", () => {
  it("moves T by elapsed time over duration and stops at 1", () => {
    expect(advance(0, 500, 2000)).toEqual({ T: 0.25, ended: false });
    expect(advance(0.9, 500, 2000)).toEqual({ T: 1, ended: true });
  });
});

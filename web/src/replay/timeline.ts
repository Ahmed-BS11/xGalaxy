/**
 * Timeline math for the goal replay.
 *
 * The whole replay is a pure function of one value T in [0, 1]: each chain step
 * owns a window of the timeline and draws itself by its local progress, and the
 * freeze frame fades in after the chain. Autoplay, looping and scrubbing are then
 * just different ways of moving T, and the math is testable without a DOM.
 *
 * Steps are spaced by their real timing (`t`, seconds before the shot), with gaps
 * clamped so a 20 s spell of keep-ball does not leave the screen idle and two
 * events in the same second still get a visible slot.
 */
import type { FreezePlayer, ReplayStep, ShotEnd } from "../bundle/types";

export interface StepWindow {
  start: number;
  end: number;
}

export interface ScheduleOptions {
  chainEnd: number;
  minStepS: number;
  maxStepS: number;
  shotStepS: number;
}

export interface Schedule {
  windows: StepWindow[];
  chainEnd: number;
}

export interface Point {
  x: number;
  y: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Timeline windows for each step, in chain order, covering [0, chainEnd]. */
export function buildSchedule(chain: readonly Pick<ReplayStep, "t">[], opts: ScheduleOptions): Schedule {
  const n = chain.length;
  if (n === 0) return { windows: [], chainEnd: 0 };
  const weights = chain.map((step, i) => {
    const next = chain[i + 1];
    if (!next) return opts.shotStepS;
    return clamp(next.t - step.t, opts.minStepS, opts.maxStepS);
  });
  const total = weights.reduce((a, b) => a + b, 0);
  const windows: StepWindow[] = [];
  let acc = 0;
  for (const w of weights) {
    const start = (acc / total) * opts.chainEnd;
    acc += w;
    windows.push({ start, end: (acc / total) * opts.chainEnd });
  }
  return { windows, chainEnd: opts.chainEnd };
}

/** Local progress of a step at timeline value T: 0 before its window, 1 after. */
export function stepProgress(w: StepWindow, T: number): number {
  if (w.end <= w.start) return T >= w.end ? 1 : 0;
  return clamp01((T - w.start) / (w.end - w.start));
}

/** Freeze-frame opacity: 0 while the chain plays, rising to 1 at T = 1. */
export function freezeOpacity(T: number, chainEnd: number): number {
  if (chainEnd >= 1) return T >= 1 ? 1 : 0;
  return clamp01((T - chainEnd) / (1 - chainEnd));
}

/** Smooth start and stop, so the ball does not move at constant speed. */
export function easeInOut(p: number): number {
  const q = clamp01(p);
  return q * q * (3 - 2 * q);
}

export function lerp(a: Point, b: Point, p: number): Point {
  return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p };
}

/** Index of the goal shot: the last step. Earlier shots are attempts in the same move. */
export function goalShotIndex(chain: readonly ReplayStep[]): number {
  return chain.length - 1;
}

/** Where a step ends: the goal shot ends at shot_end, a dribble where it started. */
export function stepEnd(chain: readonly ReplayStep[], i: number, shotEnd: ShotEnd): Point {
  const s = chain[i];
  if (!s) throw new RangeError(`step ${i} out of range`);
  if (s.type === "Dribble") return { x: s.x0, y: s.y0 };
  if (i === goalShotIndex(chain) && s.type === "Shot") return { x: shotEnd.x, y: shotEnd.y };
  return { x: s.x1, y: s.y1 };
}

/** Index of the step being drawn at T (-1 before the first, the last after the end). */
export function activeStep(schedule: Schedule, T: number): number {
  const { windows } = schedule;
  if (windows.length === 0) return -1;
  if (T < (windows[0]?.start ?? 0)) return -1;
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i]!;
    if (T < w.end) return i;
  }
  return windows.length - 1;
}

/** Ball position at T: interpolated along the active step. */
export function ballPosition(
  chain: readonly ReplayStep[],
  schedule: Schedule,
  T: number,
  shotEnd: ShotEnd,
): Point | null {
  const i = Math.max(0, activeStep(schedule, T));
  const s = chain[i];
  const w = schedule.windows[i];
  if (!s || !w) return null;
  return lerp({ x: s.x0, y: s.y0 }, stepEnd(chain, i, shotEnd), easeInOut(stepProgress(w, T)));
}

/** Players to show at the shot: the wider 360 frame when present, else the shot's own. */
export function freezePlayers(freeze: readonly FreezePlayer[]): FreezePlayer[] {
  const wide = freeze.filter((p) => p.source === "360");
  return wide.length > 0 ? wide : freeze.filter((p) => p.source === "shot");
}

/** Advance a playing timeline by dt milliseconds; returns the new T and whether it ended. */
export function advance(T: number, dtMs: number, durationMs: number): { T: number; ended: boolean } {
  const next = T + dtMs / durationMs;
  return next >= 1 ? { T: 1, ended: true } : { T: next, ended: false };
}

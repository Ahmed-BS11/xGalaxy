import { describe, expect, it } from "vitest";
import {
  MAX_PITCH,
  approach,
  dragTurn,
  flyDurationMs,
  forwardOf,
  lookAtAngles,
  smoothLook,
  stepCruise,
  stepVelocity,
  thrustFromKeys,
  turnLook,
  wheelNotches,
  type Vec3,
} from "./flight";

function run(v: Vec3, target: Vec3, rate: number, total: number, steps: number): { v: Vec3; x: Vec3 } {
  const x: Vec3 = [0, 0, 0];
  let cur = v;
  for (let i = 0; i < steps; i++) {
    const s = stepVelocity(cur, target, rate, total / steps);
    cur = s.v;
    for (let k = 0; k < 3; k++) x[k]! += s.dx[k]!;
  }
  return { v: cur, x };
}

describe("thrust from keys", () => {
  it("maps WASD and arrows to camera-space directions", () => {
    expect(thrustFromKeys(["KeyW"])).toEqual([0, 0, -1]);
    expect(thrustFromKeys(["ArrowDown"])).toEqual([0, 0, 1]);
    expect(thrustFromKeys(["KeyE"])).toEqual([0, 1, 0]);
    expect(thrustFromKeys(["KeyC"])).toEqual([0, -1, 0]);
    expect(thrustFromKeys(["KeyX", "ShiftLeft"])).toEqual([0, 0, 0]);
  });

  it("cancels opposite keys and does not stack duplicates", () => {
    expect(thrustFromKeys(["KeyW", "KeyS"])).toEqual([0, 0, 0]);
    expect(thrustFromKeys(["KeyW", "ArrowUp"])).toEqual([0, 0, -1]);
  });

  it("keeps diagonals at unit speed", () => {
    const t = thrustFromKeys(["KeyW", "KeyD"]);
    expect(Math.hypot(...t)).toBeCloseTo(1);
  });
});

describe("velocity with inertia", () => {
  it("is independent of the frame rate", () => {
    const a = run([0, 0, 0], [0, 0, -90], 3.2, 0.5, 15); // 30 fps
    const b = run([0, 0, 0], [0, 0, -90], 3.2, 0.5, 72); // 144 fps
    for (let k = 0; k < 3; k++) {
      expect(a.v[k]).toBeCloseTo(b.v[k]!, 9);
      expect(a.x[k]).toBeCloseTo(b.x[k]!, 9);
    }
  });

  it("eases in rather than snapping, and glides to a stop", () => {
    const first = stepVelocity([0, 0, 0], [0, 0, -90], 3.2, 1 / 60);
    expect(-first.v[2]).toBeGreaterThan(0);
    expect(-first.v[2]).toBeLessThan(10);
    const cruising = run([0, 0, 0], [0, 0, -90], 3.2, 3, 180);
    expect(cruising.v[2]).toBeCloseTo(-90, 0);
    // Keys released: still drifting after a quarter second, nearly stopped after four.
    const coast = run(cruising.v, [0, 0, 0], 1.6, 0.25, 15);
    expect(-coast.v[2]).toBeGreaterThan(50);
    expect(-coast.x[2]).toBeGreaterThan(0);
    expect(Math.abs(run(cruising.v, [0, 0, 0], 1.6, 4, 240).v[2])).toBeLessThan(0.2);
  });

  it("covers the exact integral of the velocity", () => {
    // From rest toward v*: x(t) = v* (t - (1 - e^{-kt}) / k).
    const k = 2;
    const t = 1;
    const { x } = run([0, 0, 0], [10, 0, 0], k, t, 1);
    expect(x[0]).toBeCloseTo(10 * (t - (1 - Math.exp(-k * t)) / k), 12);
  });
});

describe("smoothing and boost", () => {
  it("approaches a target exponentially and never overshoots", () => {
    expect(approach(1, 7, 1.8, 0)).toBe(1);
    const half = approach(1, 7, 1.8, Math.log(2) / 1.8);
    expect(half).toBeCloseTo(4);
    expect(approach(1, 7, 1.8, 100)).toBeCloseTo(7);
  });

  it("smooths the look the same way at any frame rate", () => {
    const target = { yaw: 1, pitch: 0.5 };
    let a = { yaw: 0, pitch: 0 };
    let b = { yaw: 0, pitch: 0 };
    for (let i = 0; i < 6; i++) a = smoothLook(a, target, 16, 0.1 / 6);
    b = smoothLook(b, target, 16, 0.1);
    expect(a.yaw).toBeCloseTo(b.yaw, 9);
    expect(a.pitch).toBeCloseTo(b.pitch, 9);
  });
});

describe("mouse look", () => {
  it("turns right when the mouse moves right and looks up when it moves up", () => {
    const l = turnLook({ yaw: 0, pitch: 0 }, 100, -100, 0.002);
    const f = forwardOf(l);
    expect(f[0]).toBeGreaterThan(0);
    expect(f[1]).toBeGreaterThan(0);
  });

  it("grabs the sky on a drag: the view turns against the pointer, so the stars follow it", () => {
    const l = turnLook({ yaw: 0, pitch: 0 }, ...dragTurn(100, -100, true), 0.002);
    const f = forwardOf(l);
    expect(f[0]).toBeLessThan(0);
    expect(f[1]).toBeLessThan(0);
    expect(dragTurn(7, -3, false)).toEqual([7, -3]);
  });

  it("clamps pitch short of the poles", () => {
    expect(turnLook({ yaw: 0, pitch: 0 }, 0, -1e6, 0.002).pitch).toBe(MAX_PITCH);
    expect(turnLook({ yaw: 0, pitch: 0 }, 0, 1e6, 0.002).pitch).toBe(-MAX_PITCH);
  });

  it("inverts lookAt: the forward vector points at the target", () => {
    const from: Vec3 = [100, 40, -30];
    const to: Vec3 = [-20, 10, 60];
    const f = forwardOf(lookAtAngles(from, to));
    const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const l = Math.hypot(d[0]!, d[1]!, d[2]!);
    for (let k = 0; k < 3; k++) expect(f[k]).toBeCloseTo(d[k]! / l, 9);
    const ahead = forwardOf(lookAtAngles([0, 0, 0], [0, 0, -5]));
    expect(ahead[0]).toBeCloseTo(0, 12);
    expect(ahead[1]).toBeCloseTo(0, 12);
    expect(ahead[2]).toBeCloseTo(-1, 12);
  });
});

describe("cruise speed and fly-to", () => {
  it("changes the cruise speed by one factor per step, within bounds", () => {
    expect(stepCruise(100, 1, 1.2, 5, 3000)).toBeCloseTo(120);
    expect(stepCruise(100, -1, 1.2, 5, 3000)).toBeCloseTo(100 / 1.2);
    expect(stepCruise(6, -3, 1.2, 5, 3000)).toBe(5);
    expect(stepCruise(2900, 3, 1.2, 5, 3000)).toBe(3000);
  });

  it("turns wheel deltas into signed notches: up is forward, one event at most 3", () => {
    expect(wheelNotches(-100)).toBeCloseTo(1);
    expect(wheelNotches(100)).toBeCloseTo(-1);
    expect(wheelNotches(-12)).toBeCloseTo(0.12);
    expect(wheelNotches(-5000)).toBe(3);
    // Firefox line mode: 3 lines is one notch.
    expect(wheelNotches(3, 1)).toBeCloseTo(-0.99);
  });

  it("takes longer for longer trips, within bounds", () => {
    const near = flyDurationMs(50, 900, 2600, 110);
    const far = flyDurationMs(5000, 900, 2600, 110);
    expect(near).toBeGreaterThanOrEqual(900);
    expect(far).toBeGreaterThan(near);
    expect(flyDurationMs(1e9, 900, 2600, 110)).toBe(2600);
  });
});

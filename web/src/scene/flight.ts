/**
 * Pure flight math for the first-person camera: key bindings, velocity with
 * inertia, boost ramp, cruise speed, wheel impulses, smoothed mouse look and fly-to timing.
 *
 * Every rate is a continuous-time constant (1/s) applied through exp(-rate * dt),
 * so motion is identical at 30, 60 or 144 fps: two half-frames give the same
 * result as one full frame. The React side only feeds input and copies the
 * result onto the camera.
 */
export type Vec3 = [number, number, number];

/** Camera-local thrust direction per key: x right, y up, -z forward (three.js convention). */
export const KEY_THRUST: Readonly<Record<string, Vec3>> = {
  KeyW: [0, 0, -1],
  ArrowUp: [0, 0, -1],
  KeyS: [0, 0, 1],
  ArrowDown: [0, 0, 1],
  KeyA: [-1, 0, 0],
  ArrowLeft: [-1, 0, 0],
  KeyD: [1, 0, 0],
  ArrowRight: [1, 0, 0],
  KeyE: [0, 1, 0],
  Space: [0, 1, 0],
  KeyQ: [0, -1, 0],
  // C, not Ctrl, for down: Ctrl+W closes the browser tab and cannot be intercepted.
  KeyC: [0, -1, 0],
};

export const BOOST_KEYS: ReadonlySet<string> = new Set(["ShiftLeft", "ShiftRight"]);

/** Sum of the held keys' thrust, normalised so diagonals are not faster than straight lines. */
export function thrustFromKeys(held: Iterable<string>): Vec3 {
  const t: Vec3 = [0, 0, 0];
  for (const code of held) {
    const k = KEY_THRUST[code];
    if (!k) continue;
    t[0] += k[0];
    t[1] += k[1];
    t[2] += k[2];
  }
  // Opposite keys cancel; clamp each axis so W+ArrowUp is not double speed.
  for (let i = 0; i < 3; i++) t[i] = Math.max(-1, Math.min(1, t[i]!));
  const l = Math.hypot(t[0], t[1], t[2]);
  return l > 1 ? [t[0] / l, t[1] / l, t[2] / l] : t;
}

/** Exponential approach of `current` to `target`: frame-rate independent smoothing. */
export function approach(current: number, target: number, rate: number, dt: number): number {
  return target + (current - target) * Math.exp(-rate * dt);
}

/**
 * Advance a velocity that relaxes toward `target` at `rate` (1/s) over `dt` seconds.
 * Returns the new velocity and the exact displacement over the step (the integral
 * of the exponential), so position does not depend on the frame rate either.
 */
export function stepVelocity(v: Vec3, target: Vec3, rate: number, dt: number): { v: Vec3; dx: Vec3 } {
  const e = Math.exp(-rate * dt);
  const k = rate > 0 ? (1 - e) / rate : dt;
  const nv: Vec3 = [0, 0, 0];
  const dx: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const d = v[i]! - target[i]!;
    nv[i] = target[i]! + d * e;
    dx[i] = target[i]! * dt + d * k;
  }
  return { v: nv, dx };
}

/**
 * Signed wheel notches, forward positive: wheel up (negative deltaY) flies forward.
 * One mouse notch is ~100 px; trackpads send many small deltas, so each event
 * counts in proportion, and one event never counts for more than 3 notches.
 */
export function wheelNotches(deltaY: number, deltaMode = 0): number {
  // deltaMode 1 (lines, Firefox) reports ~3 per notch instead of ~100 px.
  const px = deltaMode === 1 ? deltaY * 33 : deltaY;
  return -Math.sign(px) * Math.min(3, Math.abs(px) / 100);
}

/** Cruise speed after `notches` steps up (positive) or down: multiplicative, so each step feels the same at any speed. */
export function stepCruise(speed: number, notches: number, step: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, speed * Math.pow(step, notches)));
}

export interface Look {
  yaw: number;
  pitch: number;
}

/** Pitch stops just short of straight up/down, where yaw would flip. */
export const MAX_PITCH = (89 * Math.PI) / 180;

/** Turn the look target by a mouse movement in pixels; dragging right turns right, up looks up. */
export function turnLook(look: Look, dxPx: number, dyPx: number, sensitivity: number): Look {
  const pitch = look.pitch - dyPx * sensitivity;
  return { yaw: look.yaw - dxPx * sensitivity, pitch: Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch)) };
}

/**
 * Pointer travel to hand to turnLook for a drag. Grabbing the sky reverses it, so
 * the stars under the cursor follow it as on a map (drag right, the view turns
 * left); steering, as while holding the button to fly, keeps the first-person sign.
 */
export function dragTurn(dxPx: number, dyPx: number, grabsSky: boolean): [number, number] {
  return grabsSky ? [-dxPx, -dyPx] : [dxPx, dyPx];
}

export function smoothLook(current: Look, target: Look, rate: number, dt: number): Look {
  return { yaw: approach(current.yaw, target.yaw, rate, dt), pitch: approach(current.pitch, target.pitch, rate, dt) };
}

/** Yaw and pitch (Euler YXZ, as the camera uses) that look from `from` toward `to`. */
export function lookAtAngles(from: Vec3, to: Vec3): Look {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const h = Math.hypot(dx, dz);
  if (h < 1e-9 && Math.abs(dy) < 1e-9) return { yaw: 0, pitch: 0 };
  const pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, Math.atan2(dy, h)));
  return { yaw: Math.atan2(-dx, -dz), pitch };
}

/** Unit forward vector for a look (the camera's -z axis in world space). */
export function forwardOf(look: Look): Vec3 {
  const c = Math.cos(look.pitch);
  return [-Math.sin(look.yaw) * c, Math.sin(look.pitch), -Math.cos(look.yaw) * c];
}

/**
 * Fly-to duration: long trips take longer, but only logarithmically, so crossing
 * the whole sky is a glide of a couple of seconds rather than a slow crawl.
 */
export function flyDurationMs(distance: number, minMs: number, maxMs: number, unit: number): number {
  return Math.max(minMs, Math.min(maxMs, minMs + 420 * Math.log2(1 + distance / unit)));
}

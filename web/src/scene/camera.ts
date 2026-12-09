/**
 * Pure camera framing math: where to put the camera to look at a star or a set.
 */
export type Vec3 = [number, number, number];

export interface CameraPose {
  position: Vec3;
  target: Vec3;
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function norm(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1];
}

/**
 * Centroid of the given rows and the distance from it that covers `quantile` of
 * them (1 = every row, the true bounding sphere). A quantile below 1 keeps a few
 * far-flung results from zooming the camera out to the whole sky.
 */
export function boundingSphere(
  positions: Float32Array,
  rows: readonly number[],
  quantile = 1,
): { center: Vec3; radius: number } {
  if (rows.length === 0) return { center: [0, 0, 0], radius: 0 };
  const c: Vec3 = [0, 0, 0];
  for (const r of rows) {
    c[0] += positions[r * 3]!;
    c[1] += positions[r * 3 + 1]!;
    c[2] += positions[r * 3 + 2]!;
  }
  c[0] /= rows.length;
  c[1] /= rows.length;
  c[2] /= rows.length;
  const d = rows
    .map((r) => Math.hypot(positions[r * 3]! - c[0], positions[r * 3 + 1]! - c[1], positions[r * 3 + 2]! - c[2]))
    .sort((a, b) => a - b);
  const radius = d[Math.min(d.length - 1, Math.ceil(quantile * d.length) - 1)] ?? 0;
  return { center: c, radius };
}

/**
 * Keep the current viewing direction and back off from `center` far enough that
 * a sphere of `radius` fits the vertical field of view, but never closer than minDistance.
 */
export function framePose(from: Vec3, center: Vec3, radius: number, fovDeg: number, minDistance: number): CameraPose {
  const dir = norm(sub(from, center));
  const fit = radius / Math.sin(((fovDeg / 2) * Math.PI) / 180);
  const d = Math.max(minDistance, fit * 1.15);
  return { position: [center[0] + dir[0] * d, center[1] + dir[1] * d, center[2] + dir[2] * d], target: center };
}

/**
 * Fly toward a single star along the current line of sight and stop `focus` away.
 * Already nearer than that, the camera moves in by `closer` of the gap rather than
 * backing off (selecting a star never pushes it away), but not nearer than `min`;
 * a camera already inside `min` stays where it is and only turns.
 */
export function approachPose(from: Vec3, center: Vec3, focus: number, closer: number, min: number): CameraPose {
  const gap = sub(from, center);
  const d0 = Math.hypot(gap[0], gap[1], gap[2]);
  const dir = norm(gap);
  const d = Math.min(d0, Math.max(min, Math.min(focus, d0 * closer)));
  return { position: [center[0] + dir[0] * d, center[1] + dir[1] * d, center[2] + dir[2] * d], target: center };
}

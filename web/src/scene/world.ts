/**
 * Bundle space to scene space.
 *
 * The bundle's sky has radius 100 by contract. The scene spreads it out by
 * SETTINGS.world.scale so goals sit far apart and the camera flies between
 * them, and pulls the constellations toward the centre (each moves rigidly, so
 * its shape is kept) so travelling from one to the next is short. Doing both
 * once at load keeps every consumer (stars, lines, labels, framing, picking,
 * test hooks) in one consistent space, and the bundle contract unchanged.
 */
import type { InitialBundle } from "../bundle/loader";

export interface ClusterPull {
  /** Each constellation's centroid c moves to c * factor; 1 leaves the sky as it is. */
  factor: number;
  /** Inverse-distance power of the blend that moves field stars with the member stars around them. */
  fieldPower: number;
}

const NO_PULL: ClusterPull = { factor: 1, fieldPower: 1 };

export function toWorld(bundle: InitialBundle, scale: number, pull: ClusterPull = NO_PULL): InitialBundle {
  if (scale === 1 && pull.factor === 1) return bundle;
  const n = bundle.positions.length / 3;
  const positions = new Float32Array(bundle.positions.length);
  for (let i = 0; i < positions.length; i++) positions[i] = bundle.positions[i]! * scale;
  const k = pull.factor;
  const constellations = bundle.meta.constellations.map((c) => ({
    ...c,
    centroid: [c.centroid[0] * scale * k, c.centroid[1] * scale * k, c.centroid[2] * scale * k] as [number, number, number],
  }));
  if (k === 1 || constellations.length === 0) {
    return { ...bundle, positions, meta: { ...bundle.meta, radius: bundle.meta.radius * scale, constellations } };
  }

  // Shift of each constellation, the same for all its members: (k - 1) * centroid.
  const shiftOf = new Map<number, readonly number[]>();
  for (const c of bundle.meta.constellations) shiftOf.set(c.id, c.centroid.map((v) => (k - 1) * v * scale));
  const shift = new Float32Array(n * 3);
  const members: number[] = [];
  const field: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = shiftOf.get(bundle.cluster[i]!);
    if (s) {
      shift.set(s, i * 3);
      members.push(i);
    } else {
      // Field stars (and any id without a constellation) follow their surroundings, below.
      field.push(i);
    }
  }
  // A field star moves by an inverse-distance blend of the member stars' shifts: next
  // to a constellation it moves with it, between two it moves in between, so the
  // shift varies continuously with position and nothing tears. Blending over member
  // stars rather than centroids keeps a field star at a large constellation's edge
  // with that edge.
  const half = pull.fieldPower / 2;
  for (const i of field) {
    const x = positions[i * 3]!;
    const y = positions[i * 3 + 1]!;
    const z = positions[i * 3 + 2]!;
    let w = 0;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const j of members) {
      const d2 = (positions[j * 3]! - x) ** 2 + (positions[j * 3 + 1]! - y) ** 2 + (positions[j * 3 + 2]! - z) ** 2;
      const wj = Math.max(d2, 1e-6) ** -half;
      w += wj;
      sx += wj * shift[j * 3]!;
      sy += wj * shift[j * 3 + 1]!;
      sz += wj * shift[j * 3 + 2]!;
    }
    if (w > 0) shift.set([sx / w, sy / w, sz / w], i * 3);
  }

  let before = 0;
  let after = 0;
  for (let o = 0; o < positions.length; o += 3) {
    before = Math.max(before, Math.hypot(positions[o]!, positions[o + 1]!, positions[o + 2]!));
    positions[o] = positions[o]! + shift[o]!;
    positions[o + 1] = positions[o + 1]! + shift[o + 1]!;
    positions[o + 2] = positions[o + 2]! + shift[o + 2]!;
    after = Math.max(after, Math.hypot(positions[o]!, positions[o + 1]!, positions[o + 2]!));
  }
  // The sky radius shrinks with the stars it holds.
  const radius = bundle.meta.radius * scale * (before > 0 ? after / before : 1);
  return { ...bundle, positions, meta: { ...bundle.meta, radius, constellations } };
}

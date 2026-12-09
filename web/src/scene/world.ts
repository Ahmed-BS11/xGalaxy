/**
 * Bundle space to scene space.
 *
 * The bundle's sky has radius 100 by contract. The scene spreads it out by
 * SETTINGS.world.scale so goals sit far apart and the camera flies between
 * them. Scaling once at load keeps every consumer (stars, lines, labels,
 * framing, picking, test hooks) in one consistent space.
 */
import type { InitialBundle } from "../bundle/loader";

export function toWorld(bundle: InitialBundle, scale: number): InitialBundle {
  if (scale === 1) return bundle;
  const positions = new Float32Array(bundle.positions.length);
  for (let i = 0; i < positions.length; i++) positions[i] = bundle.positions[i]! * scale;
  return {
    ...bundle,
    positions,
    meta: {
      ...bundle.meta,
      radius: bundle.meta.radius * scale,
      constellations: bundle.meta.constellations.map((c) => ({
        ...c,
        centroid: [c.centroid[0] * scale, c.centroid[1] * scale, c.centroid[2] * scale],
      })),
    },
  };
}

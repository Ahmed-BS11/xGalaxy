/**
 * Constellation names as billboard text at cluster centroids.
 *
 * Plain DOM labels always face the camera and need no font files (a WebGL text
 * renderer would fetch fonts and add a large dependency). A projector inside
 * the canvas positions them each frame, fades them out with distance and drops
 * labels that would overlap a larger constellation's label, so the dense core
 * of the sky stays readable.
 */
import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import { Vector3 } from "three";
import type { Constellation } from "../bundle/types";
import { SETTINGS } from "../settings";
import { clusterCss } from "./colors";
import { labelElements } from "./labels";

export function labelOpacity(distance: number, near: number, far: number): number {
  if (distance <= near) return 1;
  if (distance >= far) return 0;
  const x = (distance - near) / (far - near);
  return 1 - x * x * (3 - 2 * x);
}

/** Inside the canvas: project centroids and update label transforms and opacity. */
export interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(a: LabelBox, b: LabelBox): boolean {
  return Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;
}

/**
 * Greedy declutter: visit labels in priority order and keep each one that does
 * not overlap a label already kept. Returns the kept indexes.
 */
export function declutter(boxes: readonly (LabelBox | null)[], priority: readonly number[]): Set<number> {
  const kept: LabelBox[] = [];
  const out = new Set<number>();
  for (const i of priority) {
    const b = boxes[i];
    if (!b || kept.some((k) => overlaps(k, b))) continue;
    kept.push(b);
    out.add(i);
  }
  return out;
}

export function LabelProjector({ constellations }: { constellations: readonly Constellation[] }) {
  const centroids = useMemo(() => constellations.map((c) => new Vector3(...c.centroid)), [constellations]);
  // Larger constellations win label space.
  const priority = useMemo(
    () => constellations.map((c, i) => [c.size, i] as const).sort((a, b) => b[0] - a[0]).map(([, i]) => i),
    [constellations],
  );
  const v = useMemo(() => new Vector3(), []);
  useFrame(({ camera, size }) => {
    const { fadeNear, fadeFar, padPx } = SETTINGS.labels;
    const opacity: number[] = [];
    const boxes = centroids.map((c, i) => {
      const el = labelElements[i];
      v.copy(c).project(camera);
      const o = el && v.z < 1 ? labelOpacity(camera.position.distanceTo(c), fadeNear, fadeFar) : 0;
      opacity[i] = o;
      if (!el || o <= 0.01) return null;
      return {
        x: ((v.x + 1) / 2) * size.width,
        y: ((1 - v.y) / 2) * size.height,
        w: el.offsetWidth + padPx,
        h: el.offsetHeight + padPx,
      };
    });
    const kept = declutter(boxes, priority);
    boxes.forEach((b, i) => {
      const el = labelElements[i];
      if (!el) return;
      if (!b || !kept.has(i)) {
        el.style.opacity = "0";
        return;
      }
      el.style.opacity = (opacity[i] ?? 0).toFixed(3);
      el.style.transform = `translate(${(b.x - el.offsetWidth / 2).toFixed(1)}px, ${(b.y - el.offsetHeight / 2).toFixed(1)}px)`;
    });
  });
  return null;
}

/** Outside the canvas: the label elements themselves. */
export function ConstellationLabels({ constellations }: { constellations: readonly Constellation[] }) {
  labelElements.length = constellations.length;
  return (
    <div className="constellation-labels" aria-hidden="true">
      {constellations.map((c, i) => (
        <div
          key={c.id}
          ref={(el) => {
            labelElements[i] = el;
          }}
          className="constellation-label"
          style={{ color: clusterCss(c.id), opacity: 0 }}
          title={c.blurb}
        >
          {c.name}
        </div>
      ))}
    </div>
  );
}

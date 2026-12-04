/**
 * "Find similar": LineSegments from the selected star to its top-k neighbours
 * in the chosen view (geometry, semantic or fused), nearest drawn brightest.
 */
import { useEffect, useMemo } from "react";
import { AdditiveBlending, BufferAttribute, BufferGeometry, LineBasicMaterial } from "three";
import type { InitialBundle } from "../bundle/loader";
import { useApp } from "../state/store";

export function neighborSegments(bundle: InitialBundle, row: number, rows: readonly number[]): BufferGeometry {
  const pos = new Float32Array(rows.length * 6);
  const col = new Float32Array(rows.length * 6);
  const p = bundle.positions;
  rows.forEach((r, i) => {
    pos.set([p[row * 3]!, p[row * 3 + 1]!, p[row * 3 + 2]!, p[r * 3]!, p[r * 3 + 1]!, p[r * 3 + 2]!], i * 6);
    const fade = 1 - (0.5 * i) / Math.max(1, rows.length);
    col.set([1, 0.86 * fade, 0.5 * fade, 0.55 * fade, 0.8 * fade, 1 * fade], i * 6);
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setAttribute("color", new BufferAttribute(col, 3));
  return g;
}

export function NeighborLines({ bundle }: { bundle: InitialBundle }) {
  const selected = useApp((s) => s.selected);
  const similar = useApp((s) => s.similar);
  const view = useApp((s) => s.view);
  const geometry = useMemo(() => {
    if (selected === null || !similar) return null;
    const rows = bundle.neighbors.views[view][selected] ?? [];
    return rows.length > 0 ? neighborSegments(bundle, selected, rows) : null;
  }, [bundle, selected, similar, view]);
  const material = useMemo(
    () => new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: AdditiveBlending, depthWrite: false }),
    [],
  );
  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;
  return <lineSegments name="neighbor-lines" geometry={geometry} material={material} raycast={() => null} />;
}

/**
 * The goal stars: one THREE.Points over every bundle row.
 *
 * Hover and click raycast against this object (three's Points raycast with a
 * world-space threshold); the nearest star to the ray wins, preferring lit ones,
 * so dimmed stars behind a filtered set do not steal the pointer.
 */
import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { BufferAttribute, BufferGeometry, type Intersection, type Object3D, type Points } from "three";
import type { InitialBundle } from "../bundle/loader";
import { useClips } from "../state/clips";
import { useLit } from "../state/derived";
import { useApp } from "../state/store";
import { SETTINGS } from "../settings";
import { clusterColor } from "./colors";
import { pilot } from "./pilot";
import { marqueeBoost } from "./marquee";
import { makeStarMaterial } from "./starMaterial";

export function buildStarGeometry(
  bundle: Pick<InitialBundle, "positions" | "brightness" | "size" | "cluster" | "meta">,
): BufferGeometry {
  const n = bundle.brightness.length;
  const { size, brightness } = marqueeBoost(bundle);
  const geometry = new BufferGeometry();
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set(clusterColor(bundle.cluster[i]!), i * 3);
  geometry.setAttribute("position", new BufferAttribute(bundle.positions, 3));
  geometry.setAttribute("aBrightness", new BufferAttribute(brightness, 1));
  geometry.setAttribute("aSize", new BufferAttribute(size, 1));
  geometry.setAttribute("aColor", new BufferAttribute(colors, 3));
  geometry.setAttribute("aLit", new BufferAttribute(new Float32Array(n).fill(1), 1));
  geometry.setAttribute("aHighlight", new BufferAttribute(new Float32Array(n), 1));
  geometry.setAttribute("aClip", new BufferAttribute(new Float32Array(n), 1));
  geometry.computeBoundingSphere();
  return geometry;
}

interface StarHit {
  index: number;
  distanceToRay: number;
}

/** The goal stars' object name, for the flight rig's reticle picking. */
export const STAR_LAYER_NAME = "goal-stars";

/** Nearest star to the ray among the hits, preferring lit stars over dimmed ones. */
export function nearestStar(
  intersections: readonly Intersection[],
  object: Object3D | null,
  lit: Uint8Array | null,
): number | null {
  let best: StarHit | null = null;
  let bestLit = false;
  for (const hit of intersections) {
    if (hit.object !== object || hit.index === undefined) continue;
    const isLit = lit ? lit[hit.index] === 1 : true;
    const d = hit.distanceToRay ?? Infinity;
    if (!best || (isLit && !bestLit) || (isLit === bestLit && d < best.distanceToRay)) {
      best = { index: hit.index, distanceToRay: d };
      bestLit = isLit;
    }
  }
  return best ? best.index : null;
}

function pickStar(e: ThreeEvent<PointerEvent | MouseEvent>, object: Points | null, lit: Uint8Array | null): number | null {
  return nearestStar(e.intersections, object, lit);
}

export function StarPoints({ bundle }: { bundle: InitialBundle }) {
  const ref = useRef<Points>(null);
  const dpr = useThree((s) => s.viewport.dpr);
  const raycaster = useThree((s) => s.raycaster);
  const geometry = useMemo(() => buildStarGeometry(bundle), [bundle]);
  const material = useMemo(() => makeStarMaterial(dpr), [dpr]);
  const lit = useLit();
  const hover = useApp((s) => s.hover);
  const selected = useApp((s) => s.selected);
  const similar = useApp((s) => s.similar);
  const view = useApp((s) => s.view);
  const setHover = useApp((s) => s.setHover);
  const select = useApp((s) => s.select);
  const clips = useClips((s) => s.clips);

  useEffect(() => {
    raycaster.params.Points = { threshold: SETTINGS.stars.pickThreshold };
  }, [raycaster]);

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  // Drives the clip stars' pulsing ring.
  useFrame(({ clock }) => {
    material.uniforms.uTime!.value = clock.elapsedTime;
  });

  useEffect(() => {
    if (!lit) return;
    const attr = geometry.getAttribute("aLit") as BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < lit.length; i++) arr[i] = lit[i]!;
    attr.needsUpdate = true;
  }, [lit, geometry]);

  useEffect(() => {
    if (!clips) return;
    const attr = geometry.getAttribute("aClip") as BufferAttribute;
    const arr = attr.array as Float32Array;
    arr.fill(0);
    if (clips.size <= SETTINGS.stars.clipMarkMaxShare * arr.length) {
      for (const row of clips.keys()) if (row < arr.length) arr[row] = 1;
    }
    attr.needsUpdate = true;
  }, [clips, geometry]);

  useEffect(() => {
    const attr = geometry.getAttribute("aHighlight") as BufferAttribute;
    const arr = attr.array as Float32Array;
    arr.fill(0);
    if (selected !== null) {
      if (similar) for (const r of bundle.neighbors.views[view][selected] ?? []) arr[r] = 0.45;
      arr[selected] = 1;
    }
    if (hover) arr[hover.row] = Math.max(arr[hover.row] ?? 0, 0.8);
    attr.needsUpdate = true;
  }, [geometry, bundle, hover, selected, similar, view]);

  return (
    <points
      ref={ref}
      name={STAR_LAYER_NAME}
      geometry={geometry}
      material={material}
      frustumCulled={false}
      onPointerMove={(e) => {
        // With the mouse locked the reticle picks (CameraRig); a drag-look is not a hover.
        if (pilot.locked || pilot.dragging) return;
        const row = pickStar(e, ref.current, lit);
        if (row === null) return;
        e.stopPropagation();
        const cur = useApp.getState().hover;
        if (!cur || cur.row !== row) setHover({ row, x: e.nativeEvent.clientX, y: e.nativeEvent.clientY });
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        if (pilot.locked) return;
        setHover(null);
        document.body.style.cursor = "";
      }}
      onClick={(e) => {
        // A press that turned into a drag-look, or a reticle pick, is not a click on a star.
        if (pilot.locked || pilot.dragged || e.delta > SETTINGS.flight.dragThresholdPx) return;
        const row = pickStar(e, ref.current, lit);
        if (row === null) return;
        e.stopPropagation();
        select(row);
      }}
    />
  );
}

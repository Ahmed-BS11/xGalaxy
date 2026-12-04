/**
 * OrbitControls plus camera tweens: to a clicked star, to a result set, or home.
 */
import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, type ComponentRef } from "react";
import { Vector3 } from "three";
import type { InitialBundle } from "../bundle/loader";
import { SETTINGS } from "../settings";
import { useApp } from "../state/store";
import { easeInOut } from "../replay/timeline";
import { boundingSphere, framePose, type CameraPose, type Vec3 } from "./camera";

interface Tween {
  from: CameraPose;
  to: CameraPose;
  start: number;
}

/** Radius of the origin-centred sphere holding `quantile` of the stars. */
export function quantileRadius(positions: Float32Array, quantile: number): number {
  const n = positions.length / 3;
  if (n === 0) return 1;
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) r[i] = Math.hypot(positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!);
  r.sort();
  return Math.max(1, r[Math.min(n - 1, Math.floor(quantile * (n - 1)))]!);
}

/** The opening view: the bulk of the sky fills the screen, seen slightly from above. */
export function homePose(positions: Float32Array): CameraPose {
  const { fov, homeQuantile, homeMargin } = SETTINGS.camera;
  const r = quantileRadius(positions, homeQuantile) * homeMargin;
  const d = r / Math.sin(((fov / 2) * Math.PI) / 180);
  const dir: Vec3 = [0.36, 0.26, 0.9];
  const l = Math.hypot(...dir);
  return { position: [(dir[0] / l) * d, (dir[1] / l) * d, (dir[2] / l) * d], target: [0, 0, 0] };
}

export function CameraRig({ bundle }: { bundle: InitialBundle }) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  const request = useApp((s) => s.camera);
  const tween = useRef<Tween | null>(null);

  useEffect(() => {
    if (!request || !controls.current) return;
    const from: CameraPose = {
      position: camera.position.toArray() as Vec3,
      target: controls.current.target.toArray() as Vec3,
    };
    const { fov, focusDistance } = SETTINGS.camera;
    let to: CameraPose;
    if (request.kind === "home") {
      to = homePose(bundle.positions);
    } else {
      const rows = request.kind === "star" ? [request.row] : request.rows;
      if (rows.length === 0) return;
      const { center, radius } = boundingSphere(bundle.positions, rows, SETTINGS.camera.frameQuantile);
      to = framePose(from.position, center, radius, fov, focusDistance);
    }
    tween.current = { from, to, start: performance.now() };
  }, [request, bundle, camera]);

  const a = useRef(new Vector3());
  const b = useRef(new Vector3());
  useFrame(() => {
    const t = tween.current;
    const c = controls.current;
    if (!t || !c) return;
    const p = easeInOut((performance.now() - t.start) / SETTINGS.camera.tweenMs);
    camera.position.lerpVectors(a.current.fromArray(t.from.position), b.current.fromArray(t.to.position), p);
    c.target.lerpVectors(a.current.fromArray(t.from.target), b.current.fromArray(t.to.target), p);
    c.update();
    if (p >= 1) tween.current = null;
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      rotateSpeed={0.6}
      minDistance={2}
      maxDistance={bundle.meta.radius * 6}
      onStart={() => {
        // The user grabbed the camera: let go of any running tween.
        tween.current = null;
      }}
    />
  );
}

/**
 * A small, read-mostly handle on the running scene for end-to-end tests.
 *
 * WebGL picking cannot be driven by DOM selectors, so tests ask the page where a
 * star is on screen and then move the real mouse there; hover and click still go
 * through the real raycast. Exposed on window.__xgalaxy.
 */
import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import { Vector3, type LineSegments, type Points } from "three";
import type { InitialBundle } from "../bundle/loader";
import { useApp } from "../state/store";
import { fpsMeter } from "./DevStats";

export interface XGalaxyTestHandle {
  ready: boolean;
  nGoals: number;
  /** Client (CSS pixel) coordinates of a star, or null when it is behind the camera. */
  starScreen(row: number): { x: number; y: number } | null;
  /** Stars currently marked as having a clip (the aClip attribute of the star layer). */
  clipStars(): number;
  /** Rows drawn at full brightness (the aLit attribute of the star layer); the rest are dimmed. */
  litStars(): number[];
  /** Segments currently drawn by Find similar. */
  neighborSegments(): number;
  fps(): number;
  rowOf(goalId: string): number;
  /** World position of a star (bundle position after scaling and the constellation pull). */
  starWorld(row: number): [number, number, number];
  /** Camera position and unit forward vector, for flight tests. */
  pose(): { position: [number, number, number]; forward: [number, number, number] };
  /**
   * Move the camera to a position, keeping its heading. Flight only ever adds
   * steps to the position, so the next frame carries on from there; tests use it
   * to reach an exact seat that a keyboard approach reaches only frame-timing
   * permitting.
   */
  seat(position: [number, number, number]): void;
}

declare global {
  interface Window {
    __xgalaxy?: XGalaxyTestHandle;
  }
}

export function TestHooks({ bundle }: { bundle: InitialBundle }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    const v = new Vector3();
    window.__xgalaxy = {
      ready: true,
      nGoals: bundle.manifest.n_goals,
      starScreen(row) {
        const p = bundle.positions;
        v.set(p[row * 3]!, p[row * 3 + 1]!, p[row * 3 + 2]!).project(camera);
        if (v.z > 1) return null;
        const rect = gl.domElement.getBoundingClientRect();
        return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
      },
      clipStars() {
        const stars = scene.getObjectByName("goal-stars") as Points | undefined;
        const attr = stars?.geometry.getAttribute("aClip");
        if (!attr) return 0;
        let n = 0;
        for (let i = 0; i < attr.count; i++) if (attr.getX(i) > 0) n++;
        return n;
      },
      litStars() {
        const stars = scene.getObjectByName("goal-stars") as Points | undefined;
        const attr = stars?.geometry.getAttribute("aLit");
        const rows: number[] = [];
        if (attr) for (let i = 0; i < attr.count; i++) if (attr.getX(i) > 0) rows.push(i);
        return rows;
      },
      neighborSegments() {
        const lines = scene.getObjectByName("neighbor-lines") as LineSegments | undefined;
        return lines ? lines.geometry.getAttribute("position").count / 2 : 0;
      },
      fps: () => fpsMeter.fps,
      starWorld: (row) => [bundle.positions[row * 3]!, bundle.positions[row * 3 + 1]!, bundle.positions[row * 3 + 2]!],
      rowOf: (goalId) => bundle.meta.goal_ids.indexOf(goalId),
      pose() {
        const f = camera.getWorldDirection(new Vector3());
        return { position: camera.position.toArray() as [number, number, number], forward: f.toArray() as [number, number, number] };
      },
      seat(position) {
        camera.position.set(...position);
      },
    };
    return () => {
      delete window.__xgalaxy;
    };
  }, [bundle, camera, gl, scene]);
  // Keep the store reachable for debugging in the console.
  useEffect(() => {
    (window as unknown as { __xgalaxyStore?: typeof useApp }).__xgalaxyStore = useApp;
  }, []);
  return null;
}

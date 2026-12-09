/**
 * Dev-only frame statistics and the synthetic stress layer.
 *
 * The fps meter counts frames rendered by the r3f loop over a sliding second and
 * writes into a DOM element directly (no React re-render per frame). Stress mode
 * (`?stress=100000`) adds a second Points layer of synthetic stars with the same
 * shader, to check the 60 fps target well beyond the real goal count.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { BufferAttribute, BufferGeometry, type Points } from "three";
import { SETTINGS } from "../settings";
import { makeStarMaterial } from "./starMaterial";
import { mulberry32 } from "./Starfield";

export const fpsMeter = { fps: 0, frames: 0, element: null as HTMLElement | null };

export function FpsProbe() {
  const times = useRef<number[]>([]);
  const scene = useThree((s) => s.scene);
  useFrame(() => {
    const now = performance.now();
    const t = times.current;
    t.push(now);
    while (t.length > 0 && now - t[0]! > 1000) t.shift();
    fpsMeter.fps = t.length;
    fpsMeter.frames++;
    if (fpsMeter.element && fpsMeter.frames % 15 === 0) {
      let points = 0;
      scene.traverse((o) => {
        if ((o as Points).isPoints) points += (o as Points).geometry.getAttribute("position").count;
      });
      fpsMeter.element.textContent = `${t.length} fps · ${(points / 1000).toFixed(1)}k points`;
    }
  });
  return null;
}

export function StatsOverlay() {
  return (
    <div
      className="dev-stats"
      data-testid="dev-stats"
      ref={(el) => {
        fpsMeter.element = el;
      }}
    >
      … fps
    </div>
  );
}

export function StressPoints({ count, radius }: { count: number; radius: number }) {
  const dpr = useThree((s) => s.viewport.dpr);
  const geometry = useMemo(() => {
    const n = Math.min(count, SETTINGS.dev.maxStressPoints);
    const rand = mulberry32(42);
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const bright = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // Gaussian-ish blobs: a sum of uniforms, clipped to the sky radius.
      const g = (): number => (rand() + rand() + rand() - 1.5) * radius * 0.55;
      pos.set([g(), g(), g()], i * 3);
      col.set([0.5 + 0.5 * rand(), 0.5 + 0.5 * rand(), 0.8], i * 3);
      bright[i] = 0.05 + 0.95 * rand();
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setAttribute("aBrightness", new BufferAttribute(bright, 1));
    g.setAttribute("aSize", new BufferAttribute(new Float32Array(n).fill(1), 1));
    g.setAttribute("aColor", new BufferAttribute(col, 3));
    g.setAttribute("aLit", new BufferAttribute(new Float32Array(n).fill(1), 1));
    g.setAttribute("aHighlight", new BufferAttribute(new Float32Array(n), 1));
    g.setAttribute("aClip", new BufferAttribute(new Float32Array(n), 1));
    return g;
  }, [count, radius]);
  const material = useMemo(() => makeStarMaterial(dpr), [dpr]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <points geometry={geometry} material={material} frustumCulled={false} raycast={() => null} />;
}

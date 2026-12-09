/**
 * Faint background stars on a far shell, for depth. Not pickable.
 */
import { useMemo } from "react";
import { BufferAttribute, BufferGeometry } from "three";
import { SETTINGS } from "../settings";

/** Deterministic PRNG so the backdrop is the same on every load (and in screenshots). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function Starfield() {
  const geometry = useMemo(() => {
    const { backgroundCount: n, backgroundRadius: r } = SETTINGS.stars;
    const rand = mulberry32(7);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      // Uniform direction, radius in the outer shell.
      const u = rand() * 2 - 1;
      const phi = rand() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const rr = r * (0.6 + 0.4 * rand());
      pos.set([rr * s * Math.cos(phi), rr * s * Math.sin(phi), rr * u], i * 3);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    return g;
  }, []);
  return (
    <points geometry={geometry} raycast={() => null}>
      <pointsMaterial size={1.3} sizeAttenuation={false} color="#8fa3c8" transparent opacity={0.45} depthWrite={false} />
    </points>
  );
}

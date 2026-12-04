/**
 * Star colours: one hue per constellation, a pale blue-white for field stars.
 *
 * Golden-angle hue steps keep neighbouring cluster ids visually distinct
 * without a hand-made palette that would run out at ~55 clusters.
 */
import { NOISE_CLUSTER } from "../bundle/types";

export type Rgb = [number, number, number];

const FIELD_STAR: Rgb = [0.62, 0.7, 0.86];
const GOLDEN_ANGLE = 137.508;

function hslToRgb(h: number, s: number, l: number): Rgb {
  const k = (n: number): number => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)];
}

export function clusterColor(cluster: number): Rgb {
  if (cluster === NOISE_CLUSTER) return FIELD_STAR;
  return hslToRgb((cluster * GOLDEN_ANGLE + 200) % 360, 0.7, 0.62);
}

export function clusterCss(cluster: number): string {
  const [r, g, b] = clusterColor(cluster).map((v) => Math.round(v * 255));
  return `rgb(${r}, ${g}, ${b})`;
}

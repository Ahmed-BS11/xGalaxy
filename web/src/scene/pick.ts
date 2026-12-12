/**
 * Which goal star is under the pointer (or the reticle).
 *
 * The raycast against the star layer only gathers candidates: three's Points
 * raycast keeps every star within a world-space threshold of the ray, and the
 * distance to the ray in world units grows with depth. Ranking by that distance
 * favours whatever is nearest the camera: a star a few units away (even one
 * behind the camera, whose distance to the ray is its distance to the eye) beat
 * the star drawn under the cursor, so from inside a constellation a click picked
 * a neighbour instead of the goal aimed at. Candidates are therefore ranked on
 * screen: the pointer must fall within the star's drawn sprite (at least
 * stars.pickMinPx wide, so far stars stay easy to hit), and the star whose
 * sprite it is nearest the centre of, relative to the sprite's size, wins;
 * lit stars still win over dimmed ones.
 */
import { Vector3, type BufferGeometry, type Camera, type Intersection, type Object3D } from "three";
import { SETTINGS } from "../settings";
import { starSizePx } from "./starMaterial";

/** A star the ray passed near, measured on screen. */
export interface StarCandidate {
  index: number;
  lit: boolean;
  /** Pointer distance from the star's projected centre (CSS px). */
  distPx: number;
  /** Radius within which the pointer is on the star (CSS px). */
  radiusPx: number;
}

/** The pointer in normalised device coordinates, and the canvas size in CSS px. */
export interface PickView {
  camera: Camera;
  pointer: { x: number; y: number };
  width: number;
  height: number;
}

/** The candidate under the pointer: lit first, then nearest its centre relative to its size. */
export function bestCandidate(candidates: readonly StarCandidate[]): number | null {
  let best: StarCandidate | null = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    if (c.distPx > c.radiusPx) continue;
    const score = c.distPx / c.radiusPx;
    if (!best || (c.lit && !best.lit) || (c.lit === best.lit && score < bestScore)) {
      best = c;
      bestScore = score;
    }
  }
  return best ? best.index : null;
}

/** Drawn sprite radius (CSS px) of star `i` at `depth`, as the star shader sizes it. */
function spriteRadiusPx(geometry: BufferGeometry, i: number, depth: number): number {
  const attr = (name: string) => geometry.getAttribute(name)?.getX(i) ?? 0;
  const clip = attr("aClip");
  const size = attr("aSize") * (1 + 1.6 * attr("aHighlight")) * (1 + clip);
  const px = Math.max(starSizePx(size, attr("aBrightness"), depth), clip * SETTINGS.stars.clipMinSizePx);
  return px / 2;
}

const v = new Vector3();

/** The star under the pointer among the raycast hits on the star layer, or null. */
export function nearestStar(
  intersections: readonly Intersection[],
  object: Object3D | null,
  lit: Uint8Array | null,
  view: PickView,
): number | null {
  if (!object || !("geometry" in object)) return null;
  const geometry = object.geometry as BufferGeometry;
  const position = geometry.getAttribute("position");
  const { camera, pointer, width, height } = view;
  const near = "near" in camera ? (camera.near as number) : 0;
  const minPx = SETTINGS.stars.pickMinPx;
  const seen = new Set<number>();
  const candidates: StarCandidate[] = [];
  for (const hit of intersections) {
    const i = hit.index;
    if (hit.object !== object || i === undefined || seen.has(i)) continue;
    seen.add(i);
    v.fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    const depth = -v.z;
    // Behind the camera or closer than the near plane: not drawn, so not under the pointer.
    if (depth <= near) continue;
    v.applyMatrix4(camera.projectionMatrix);
    const distPx = Math.hypot(((v.x - pointer.x) * width) / 2, ((v.y - pointer.y) * height) / 2);
    candidates.push({
      index: i,
      lit: lit ? lit[i] === 1 : true,
      distPx,
      radiusPx: Math.max(minPx, spriteRadiusPx(geometry, i, depth)),
    });
  }
  return bestCandidate(candidates);
}

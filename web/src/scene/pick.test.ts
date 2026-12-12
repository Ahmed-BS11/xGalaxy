import { BufferAttribute, BufferGeometry, PerspectiveCamera, Points, Raycaster, Vector2, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { SETTINGS } from "../settings";
import { bestCandidate, nearestStar } from "./pick";

const W = 1280;
const H = 800;

/** A star layer with the shader's attributes, every star size 1 and brightness 0.8. */
function layer(points: readonly [number, number, number][]): Points {
  const n = points.length;
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(Float32Array.from(points.flat()), 3));
  g.setAttribute("aSize", new BufferAttribute(new Float32Array(n).fill(1), 1));
  g.setAttribute("aBrightness", new BufferAttribute(new Float32Array(n).fill(0.8), 1));
  g.setAttribute("aHighlight", new BufferAttribute(new Float32Array(n), 1));
  g.setAttribute("aClip", new BufferAttribute(new Float32Array(n), 1));
  g.computeBoundingSphere();
  const p = new Points(g);
  p.updateMatrixWorld();
  return p;
}

/** Camera at the origin looking down -z. */
function camera(): PerspectiveCamera {
  const c = new PerspectiveCamera(SETTINGS.camera.fov, W / H, SETTINGS.camera.near, SETTINGS.camera.far);
  c.updateMatrixWorld();
  return c;
}

/** Pick at a pixel, the way the star layer does: raycast for candidates, then rank on screen. */
function pickAt(stars: Points, cam: PerspectiveCamera, px: number, py: number): number | null {
  const pointer = new Vector2((px / W) * 2 - 1, -(py / H) * 2 + 1);
  const ray = new Raycaster();
  ray.params.Points = { threshold: SETTINGS.stars.pickThreshold };
  ray.setFromCamera(pointer, cam);
  return nearestStar(ray.intersectObject(stars, false), stars, null, { camera: cam, pointer, width: W, height: H });
}

/** Screen pixel of a world point. */
function screenOf(cam: PerspectiveCamera, p: [number, number, number]): [number, number] {
  const v = new Vector3(...p).project(cam);
  return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
}

describe("star picking", () => {
  it("picks the far star under the pointer over a neighbour next to the camera", () => {
    // Inside a constellation: a star 10 units ahead and ~165 px off the pointer
    // (clear of its 200 px disc), one 2 units behind the eye, and the goal aimed
    // at 3000 units ahead. Ranked by world distance to the ray (2.4 and 2 units,
    // against ~3.5 for the goal 1 px off) the near ones won, so a click never
    // reached the far goal.
    const cam = camera();
    const stars = layer([
      [2.5, 0.1, -10],
      [0, 0, 2],
      [40, 30, -3000],
    ]);
    const [x, y] = screenOf(cam, [40, 30, -3000]);
    expect(pickAt(stars, cam, x + 1, y)).toBe(2);
  });

  it("picks an approached star anywhere on its disc, and nothing well off it", () => {
    const cam = camera();
    const d = SETTINGS.camera.focusMin;
    const stars = layer([
      [0, 0, -d],
      [300, 200, -3000],
    ]);
    const [x, y] = screenOf(cam, [0, 0, -d]);
    // A typical star is ~200 px wide at the closest a selection stops.
    expect(pickAt(stars, cam, x + 80, y)).toBe(0);
    expect(pickAt(stars, cam, x, y - 80)).toBe(0);
    expect(pickAt(stars, cam, x + 300, y)).toBeNull();
  });

  it("never picks a star behind the camera", () => {
    const cam = camera();
    const stars = layer([[0, 0, 5]]);
    expect(pickAt(stars, cam, W / 2, H / 2)).toBeNull();
  });

  it("keeps a small far star an easy target", () => {
    const cam = camera();
    const stars = layer([[0, 0, -4000]]);
    const [x, y] = screenOf(cam, [0, 0, -4000]);
    expect(pickAt(stars, cam, x + SETTINGS.stars.pickMinPx - 1, y)).toBe(0);
    expect(pickAt(stars, cam, x + 3 * SETTINGS.stars.pickMinPx, y)).toBeNull();
  });

  it("ranks lit stars first, then by distance relative to sprite size", () => {
    const big = { index: 0, lit: true, distPx: 40, radiusPx: 100 };
    const small = { index: 1, lit: true, distPx: 2, radiusPx: 8 };
    expect(bestCandidate([big, small])).toBe(1);
    expect(bestCandidate([big, { ...small, lit: false }])).toBe(0);
    expect(bestCandidate([{ ...big, distPx: 120 }])).toBeNull();
  });
});

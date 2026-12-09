import { describe, expect, it } from "vitest";
import type { InitialBundle } from "../bundle/loader";
import { wrapAround } from "./Starfield";
import { toWorld } from "./world";

describe("endless space", () => {
  it("wraps a dust point to its copy nearest the camera", () => {
    expect(wrapAround(10, 0, 100)).toBe(10);
    expect(wrapAround(10, 1000, 100)).toBe(1010);
    expect(wrapAround(90, 0, 100)).toBe(-10);
    for (const cam of [-12345.5, -1, 0, 3, 777.7, 1e6]) {
      expect(Math.abs(wrapAround(42, cam, 100) - cam)).toBeLessThanOrEqual(50);
    }
  });

  it("scales the bundle into world space without touching the source", () => {
    const bundle = {
      positions: Float32Array.from([1, 2, 3]),
      meta: { radius: 100, constellations: [{ id: 0, centroid: [1, 0, -1] }] },
    } as unknown as InitialBundle;
    const w = toWorld(bundle, 8);
    expect([...w.positions]).toEqual([8, 16, 24]);
    expect(w.meta.radius).toBe(800);
    expect(w.meta.constellations[0]!.centroid).toEqual([8, 0, -8]);
    expect([...bundle.positions]).toEqual([1, 2, 3]);
    expect(toWorld(bundle, 1)).toBe(bundle);
  });
});

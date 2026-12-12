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

describe("cluster pull", () => {
  // Two constellations of three stars around (10, 0, 0) and (-10, 0, 0), and two
  // field stars: one beside constellation 0, one halfway between the two.
  const F = 0xffff;
  const raw = [
    [11, 0, 0], [9, 1, 0], [10, -1, 1],
    [-11, 0, 0], [-9, 1, 0], [-10, 0, -1],
    [12.5, 0, 0], [0, 0, 0],
  ];
  const bundle = {
    positions: Float32Array.from(raw.flat()),
    cluster: Uint16Array.from([0, 0, 0, 1, 1, 1, F, F]),
    meta: {
      radius: 100,
      constellations: [
        { id: 0, centroid: [10, 0, 0] },
        { id: 1, centroid: [-10, 0, 0] },
      ],
    },
  } as unknown as InitialBundle;
  const at = (b: InitialBundle, i: number) => [...b.positions.slice(i * 3, i * 3 + 3)];
  const gap = (b: InitialBundle, i: number, j: number) => Math.hypot(...at(b, i).map((v, a) => v - at(b, j)[a]!));
  const pulled = toWorld(bundle, 2, { factor: 0.5, fieldPower: 3 });

  it("moves each constellation rigidly toward the centre", () => {
    for (const [i, j] of [[0, 1], [0, 2], [1, 2], [3, 4], [3, 5], [4, 5]] as const) {
      expect(gap(pulled, i, j)).toBeCloseTo(2 * gap(bundle, i, j), 4);
    }
    expect(pulled.meta.constellations[0]!.centroid).toEqual([10, 0, 0]);
    expect(pulled.meta.constellations[1]!.centroid).toEqual([-10, 0, 0]);
    // Rows 0 and 3 sit at x = +-22 after scaling; each constellation moves by half its centroid (10).
    expect(at(pulled, 0)[0]! - at(pulled, 3)[0]!).toBeCloseTo(44 - 20, 4);
    expect(pulled.meta.radius).toBeLessThan(200);
  });

  it("moves field stars with the stars around them", () => {
    // Beside constellation 0: nearly its shift (-10 along x after scaling).
    expect(at(pulled, 6)[0]! - 25).toBeCloseTo(-10, 0);
    expect(at(pulled, 6)[0]! - 25).toBeLessThan(-9);
    // Halfway between two symmetric constellations: their shifts cancel.
    expect(Math.abs(at(pulled, 7)[0]!)).toBeLessThan(0.5);
  });

  it("shifts a field star continuously as it moves", () => {
    const shiftAt = (x: number) => {
      const b = { ...bundle, positions: Float32Array.from([...raw.slice(0, 6).flat(), x, 0.3, 0, 0, 0, 0]) };
      return at(toWorld(b, 2, { factor: 0.5, fieldPower: 3 }), 6)[0]! - 2 * x;
    };
    let prev = shiftAt(-15);
    for (let x = -15 + 0.05; x <= 15; x += 0.05) {
      const s = shiftAt(x);
      expect(Math.abs(s - prev)).toBeLessThan(0.5);
      prev = s;
    }
  });

  it("leaves the sky as it is with factor 1", () => {
    const w = toWorld(bundle, 2, { factor: 1, fieldPower: 3 });
    expect([...w.positions]).toEqual(raw.flat().map((v) => v * 2));
    expect(toWorld(bundle, 1, { factor: 1, fieldPower: 3 })).toBe(bundle);
  });
});

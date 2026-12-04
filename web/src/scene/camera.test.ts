import { describe, expect, it } from "vitest";
import { labelOpacity } from "./ConstellationLabels";
import { boundingSphere, framePose } from "./camera";

describe("camera framing", () => {
  it("computes the bounding sphere of rows", () => {
    const pos = Float32Array.from([0, 0, 0, 2, 0, 0, 100, 100, 100]);
    const s = boundingSphere(pos, [0, 1]);
    expect(s.center).toEqual([1, 0, 0]);
    expect(s.radius).toBe(1);
    expect(boundingSphere(pos, []).radius).toBe(0);
    // With a quantile, the far outlier does not set the radius.
    const many = Float32Array.from([1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 60]);
    const rows = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    expect(boundingSphere(many, rows).radius).toBeGreaterThan(50);
    expect(boundingSphere(many, rows, 0.8).radius).toBeLessThan(10);
  });

  it("keeps the viewing direction and fits the sphere in the field of view", () => {
    const pose = framePose([0, 0, 100], [0, 0, 0], 10, 60, 5);
    expect(pose.target).toEqual([0, 0, 0]);
    expect(pose.position[0]).toBeCloseTo(0);
    expect(pose.position[2]).toBeCloseTo(23); // 10 / sin(30°) * 1.15
    expect(framePose([0, 0, 100], [0, 0, 0], 0, 60, 22).position[2]).toBeCloseTo(22);
  });
});

describe("label fade", () => {
  it("is opaque near, invisible far and monotone between", () => {
    expect(labelOpacity(50, 100, 300)).toBe(1);
    expect(labelOpacity(400, 100, 300)).toBe(0);
    expect(labelOpacity(150, 100, 300)).toBeGreaterThan(labelOpacity(250, 100, 300));
  });
});

describe("label declutter", () => {
  it("keeps higher-priority labels and drops overlapping ones", async () => {
    const { declutter } = await import("./ConstellationLabels");
    const boxes = [
      { x: 0, y: 0, w: 100, h: 20 },
      { x: 50, y: 5, w: 100, h: 20 },
      { x: 300, y: 0, w: 100, h: 20 },
      null,
    ];
    expect([...declutter(boxes, [1, 0, 2, 3])].sort()).toEqual([1, 2]);
    expect([...declutter(boxes, [0, 1, 2])].sort()).toEqual([0, 2]);
  });
});

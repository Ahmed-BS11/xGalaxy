import { describe, expect, it } from "vitest";
import { SETTINGS } from "../settings";
import { starSizePx } from "./starMaterial";

describe("star sprite size", () => {
  const typical = (depth: number) => starSizePx(1, 0.8, depth);

  it("keeps the sky a field of points and swells the star you approach", () => {
    // Home and cluster-framing distances: points of a few pixels.
    expect(typical(3000)).toBeLessThan(4);
    expect(typical(1000)).toBeLessThan(10);
    // Flown up to (the closest a selection stops): a large disc.
    expect(typical(SETTINGS.camera.focusMin)).toBeGreaterThanOrEqual(150);
  });

  it("grows as 1/d far away and faster than that inside the swell distance", () => {
    const s = SETTINGS.stars;
    expect(typical(2 * s.swellDistance) / typical(4 * s.swellDistance)).toBeCloseTo(2);
    expect(typical(s.swellDistance / 2) / typical(s.swellDistance)).toBeCloseTo(4);
    for (let d = 20; d < 5000; d *= 1.3) expect(typical(d)).toBeGreaterThanOrEqual(typical(d * 1.3));
  });

  it("clamps to the configured range", () => {
    expect(typical(1)).toBe(SETTINGS.stars.maxSizePx);
    expect(typical(1e7)).toBe(SETTINGS.stars.minSizePx);
  });
});

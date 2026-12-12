import { describe, expect, it } from "vitest";
import { prefetchAllowed } from "./prefetch";

const SLOW = ["slow-2g", "2g", "3g"];

describe("prefetchAllowed", () => {
  it("prefetches on fast or unknown connections", () => {
    expect(prefetchAllowed(undefined, SLOW)).toBe(true);
    expect(prefetchAllowed({}, SLOW)).toBe(true);
    expect(prefetchAllowed({ effectiveType: "4g", saveData: false }, SLOW)).toBe(true);
  });

  it("skips data-saver and slow connections", () => {
    expect(prefetchAllowed({ saveData: true, effectiveType: "4g" }, SLOW)).toBe(false);
    for (const t of SLOW) expect(prefetchAllowed({ effectiveType: t }, SLOW)).toBe(false);
  });
});

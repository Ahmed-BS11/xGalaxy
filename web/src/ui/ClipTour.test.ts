import { describe, expect, it } from "vitest";
import { nextClipRow } from "./ClipTour";

describe("clip tour", () => {
  it("starts at the first clip, steps in order and wraps around", () => {
    const rows = [12, 40, 7];
    expect(nextClipRow(rows, null, new Set())).toBe(12);
    expect(nextClipRow(rows, 12, new Set())).toBe(40);
    expect(nextClipRow(rows, 7, new Set())).toBe(12);
  });

  it("skips blocked clips and gives up when every clip is blocked", () => {
    const rows = [12, 40, 7];
    expect(nextClipRow(rows, 12, new Set([40]))).toBe(7);
    expect(nextClipRow(rows, null, new Set([12]))).toBe(40);
    // A blocked current clip restarts from the first open one.
    expect(nextClipRow(rows, 40, new Set([40]))).toBe(12);
    expect(nextClipRow(rows, null, new Set(rows))).toBeNull();
  });
});

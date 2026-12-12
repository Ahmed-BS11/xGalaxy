import { describe, expect, it } from "vitest";
import { NOISE_CLUSTER } from "../bundle/types";
import { focusRows, maskRows } from "./focus";

const N = NOISE_CLUSTER;

describe("technique focus", () => {
  it("lists the set rows of a mask", () => {
    expect(maskRows(Uint8Array.from([0, 1, 1, 0, 1]))).toEqual([1, 2, 4]);
    expect(maskRows(new Uint8Array(3))).toEqual([]);
  });

  it("keeps only the dominant constellation when it holds enough of the rows", () => {
    const cluster = Uint16Array.from([0, 0, 0, 1, N]);
    expect(focusRows([0, 1, 2, 3, 4], cluster, 0.5)).toEqual([0, 1, 2]);
  });

  it("frames every row when no constellation dominates", () => {
    const cluster = Uint16Array.from([0, 1, 2, N, N]);
    expect(focusRows([0, 1, 2, 3, 4], cluster, 0.5)).toEqual([0, 1, 2, 3, 4]);
  });

  it("never treats field stars as a cluster", () => {
    const cluster = Uint16Array.from([N, N, N, 1]);
    expect(focusRows([0, 1, 2, 3], cluster, 0.5)).toEqual([0, 1, 2, 3]);
  });

  it("returns nothing for no rows", () => {
    expect(focusRows([], Uint16Array.from([0]), 0.5)).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { BundleClient } from "../bundle/loader";
import type { Chip } from "../bundle/types";
import { FIXTURE_BASE, fixtureFetcher } from "../testing/fixtureBundle";
import { cleanRemainder, fold, indexChips, parseQuery } from "./matcher";
import { cosineSearch, dequantize, sortByXgAscending } from "./rank";

const chips: Chip[] = [
  { text: "Real Madrid Castilla", field: "team", value: 3, count: 1 },
  { text: "Lukáš Provod", field: "player", value: 9, count: 1 },
  { text: "Real Madrid", field: "team", value: 2, count: 9 },
  { text: "UEFA Euro", field: "competition", value: 1, count: 4 },
  { text: "Ra", field: "player", value: 1, count: 1 },
];
const index = indexChips(chips);

describe("parseQuery", () => {
  it("takes the longest name first and leaves the rest as text", () => {
    const q = parseQuery("curling shot Real Madrid Castilla", index);
    expect(q.chips.map((c) => c.value)).toEqual([3]);
    expect(q.remainder).toBe("curling shot");
  });

  it("matches case- and accent-insensitively on whole words only", () => {
    const q = parseQuery("lukas provod volley in uefa euro", index);
    expect(q.chips.map((c) => c.text)).toEqual(["Lukáš Provod", "UEFA Euro"]);
    expect(q.remainder).toBe("volley in");
    // "Ra" must not match inside "Rabona".
    expect(parseQuery("Rabona", index).chips).toEqual([]);
  });

  it("returns an empty remainder when only names and connectors are left", () => {
    expect(parseQuery("Real Madrid in UEFA Euro", index).remainder).toBe("");
    expect(parseQuery("", index)).toEqual({ chips: [], remainder: "" });
  });

  it("does not duplicate a chip named twice", () => {
    expect(parseQuery("Real Madrid vs real madrid", index).chips).toHaveLength(1);
  });

  it("folds without changing length", () => {
    const s = "Ismaïla Sarr Ødegaard straße";
    expect(fold(s)).toHaveLength(s.length);
    expect(fold("Ismaïla")).toBe("ismaila");
    expect(cleanRemainder("  , header , ")).toBe("header");
  });
});

describe("ranking", () => {
  it("finds a stored vector as its own nearest neighbour, within the allowed rows", async () => {
    const bundle = new BundleClient(FIXTURE_BASE, { fetcher: fixtureFetcher() });
    const s = await bundle.search();
    const q = dequantize(s, 2);
    let norm = 0;
    for (const v of q) norm += v * v;
    for (let d = 0; d < q.length; d++) q[d]! /= Math.sqrt(norm);
    const top = cosineSearch(s, q, null, 3);
    expect(top[0]!.row).toBe(s.rows[2]);
    expect(top[0]!.score).toBeCloseTo(1, 2);
    expect(top[0]!.score).toBeGreaterThan(top[1]!.score);
    const allowed = new Uint8Array(7).fill(1);
    allowed[s.rows[2]!] = 0;
    expect(cosineSearch(s, q, allowed, 10).map((r) => r.row)).not.toContain(s.rows[2]);
  });

  it("sorts allowed rows by xG ascending", () => {
    expect(sortByXgAscending([0.5, 0.1, 0.3, 0.05], Uint8Array.from([1, 1, 1, 0]))).toEqual([1, 2, 0]);
  });
});

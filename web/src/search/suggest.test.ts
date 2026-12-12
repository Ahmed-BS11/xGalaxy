import { describe, expect, it } from "vitest";
import type { Chip, Constellation } from "../bundle/types";
import { deriveAliases } from "./aliases";
import { indexChips } from "./matcher";
import { applySuggestion, indexSuggestions, suggest } from "./suggest";

const chips: Chip[] = [
  { text: "Lionel Andrés Messi Cuccittini", field: "player", value: 1, count: 749 },
  { text: "Real Madrid", field: "team", value: 2, count: 300 },
  { text: "Real Betis", field: "team", value: 3, count: 40 },
  { text: "Mesut Özil", field: "player", value: 4, count: 30 },
  { text: "Premier League", field: "competition", value: 0, count: 900 },
];
const constellations: Constellation[] = [
  { id: 4, name: "Close Range Volleys", blurb: "", size: 528, centroid: [0, 0, 0], medoid: 0 },
];
const settings = { minLength: 4, dominance: 3, minGoals: 3 };
const index = indexSuggestions(indexChips(chips, deriveAliases(chips, constellations, settings)), constellations);
const texts = (q: string) => suggest(q, index, 8).map((s) => s.text);

describe("suggest", () => {
  it("completes any word of a name, most goals first", () => {
    expect(texts("mes")).toEqual(["Lionel Andrés Messi Cuccittini", "Mesut Özil"]);
    expect(texts("ozi")).toEqual(["Mesut Özil"]);
    expect(texts("real")).toEqual(["Real Madrid", "Real Betis"]);
    expect(texts("volleys")).toEqual(["Close Range Volleys"]);
  });

  it("completes the end of a longer query and replaces only that", () => {
    const [s] = suggest("volley by lionel me", index, 8);
    expect(s).toMatchObject({ kind: "player", from: 10 });
    expect(applySuggestion("volley by lionel me", s!)).toBe("volley by Lionel Andrés Messi Cuccittini");
  });

  it("stays quiet for short fragments, a finished word, or a name already typed", () => {
    expect(texts("m")).toEqual([]);
    expect(texts("real ")).toEqual([]);
    expect(texts("Real Madrid")).toEqual([]);
    expect(texts("xyz")).toEqual([]);
  });

  it("limits the list and tags constellations with their id", () => {
    expect(suggest("re", index, 1)).toHaveLength(1);
    expect(suggest("close", index, 8)[0]).toMatchObject({ kind: "constellation", cluster: 4, count: 528 });
  });

  it("offers the player behind a short name typed just before, replacing only that name", () => {
    const [s] = suggest("messi fr", index, 8);
    expect(s).toMatchObject({ kind: "player", text: "Lionel Andrés Messi Cuccittini", from: 0, to: 5 });
    expect(applySuggestion("messi fr", s!)).toBe("Lionel Andrés Messi Cuccittini fr");
    expect(texts("free kick mes")[0]).toBe("Lionel Andrés Messi Cuccittini");
    expect(texts("free kick messi")).toEqual(["Lionel Andrés Messi Cuccittini"]);
  });
});

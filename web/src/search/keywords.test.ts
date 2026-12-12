import { describe, expect, it } from "vitest";
import type { Constellation, GoalColumns, Vocab } from "../bundle/types";
import { detectKeywords, hasFreeText, indexKeywords, keywordMask, removeFromQuery } from "./keywords";

/** The vocab of the full data for the fields keywords use. */
const vocab: Vocab = {
  competition: [],
  season: [],
  team: [],
  player: [],
  stage: [],
  technique: ["Backheel", "Diving Header", "Half Volley", "Lob", "Normal", "Overhead Kick", "Volley"],
  body_part: ["Head", "Left Foot", "Other", "Right Foot"],
  play_pattern: ["From Corner", "From Counter", "From Free Kick", "From Goal Kick", "From Keeper", "From Kick Off", "From Throw In", "Other", "Regular Play"],
  shot_type: ["Corner", "Free Kick", "Open Play", "Penalty"],
};

function constellation(id: number, name: string): Constellation {
  return { id, name, blurb: "", size: 1, centroid: [0, 0, 0], medoid: 0 };
}

const index = indexKeywords(vocab, [constellation(7, "Corner Headers"), constellation(9, "Lobbed Finishes")]);

const labels = (q: string): string[] => detectKeywords(q, index).keywords.map((k) => k.label);

describe("detectKeywords", () => {
  it("maps football words to vocab values", () => {
    expect(labels("left foot volley")).toEqual(["Left foot", "Volley"]);
    expect(labels("a header from a corner")).toEqual(["Header", "Corner"]);
    expect(labels("Free-kick")).toEqual(["Free kick"]);
    expect(labels("on the counter attack")).toEqual(["Counter-attack"]);
    expect(labels("penalties")).toEqual(["Penalty"]);
    expect(labels("chipped finish")).toEqual(["Lob"]);
    const header = detectKeywords("headed", index).keywords[0]!;
    expect(header.fields).toEqual({ body_part: [0], technique: [1] });
  });

  it("prefers the longest phrase and does not match inside words", () => {
    expect(labels("half volley")).toEqual(["Half volley"]);
    expect(labels("diving header")).toEqual(["Diving header"]);
    expect(labels("encounter, pencil, chipping")).toEqual([]);
  });

  it("reads placement and areas as free text", () => {
    expect(labels("curling shot into the top corner")).toEqual([]);
    expect(labels("bottom left corner")).toEqual([]);
    expect(labels("from the edge of the penalty box")).toEqual([]);
    expect(labels("corner of the box")).toEqual([]);
  });

  it("finds constellation names before the words inside them", () => {
    const m = detectKeywords("corner headers", index);
    expect(m.keywords.map((k) => [k.kind, k.cluster])).toEqual([["constellation", 7]]);
    expect(m.rest).toBe("");
  });

  it("keeps the typed words and returns the rest", () => {
    const m = detectKeywords("Volley from outside the box", index);
    expect(m.keywords[0]!.match).toBe("Volley");
    expect(m.rest).toBe("from outside the box");
    expect(hasFreeText(m.rest)).toBe(true);
    expect(hasFreeText(detectKeywords("a header from a corner", index).rest)).toBe(false);
  });

  it("skips rules whose values the bundle lacks", () => {
    const small = indexKeywords({ ...vocab, body_part: ["Left Foot", "Right Foot"], technique: ["Normal"] }, []);
    expect(detectKeywords("header", small).keywords).toEqual([]);
    expect(detectKeywords("left foot header", small).rest).toBe("header");
  });
});

describe("keywordMask", () => {
  const goals = {
    technique: [6, 2, 4, 3],
    body_part: [1, 3, 0, 1],
    play_pattern: [8, 0, 0, 8],
    shot_type: [2, 2, 2, 2],
  } as unknown as GoalColumns;
  const cluster = [7, 7, 7, 9];
  const all = Uint8Array.from([1, 1, 1, 1]);

  it("ANDs keywords and ORs the values of one keyword", () => {
    const k = (q: string) => detectKeywords(q, index).keywords;
    expect([...keywordMask(goals, cluster, all, k("volley"))]).toEqual([1, 1, 0, 0]);
    expect([...keywordMask(goals, cluster, all, k("left foot volley"))]).toEqual([1, 0, 0, 0]);
    expect([...keywordMask(goals, cluster, all, k("corner header"))]).toEqual([0, 0, 1, 0]);
    expect([...keywordMask(goals, cluster, all, k("lobbed finishes"))]).toEqual([0, 0, 0, 1]);
    expect([...keywordMask(goals, cluster, Uint8Array.from([0, 1, 1, 1]), k("volley"))]).toEqual([0, 1, 0, 0]);
  });
});

describe("removeFromQuery", () => {
  it("drops the first occurrence, ignoring case and accents", () => {
    expect(removeFromQuery("Lukas Provod volley", "Lukáš Provod")).toBe("volley");
    expect(removeFromQuery("left foot volley", "volley")).toBe("left foot");
    expect(removeFromQuery("volley", "header")).toBe("volley");
  });
});

import { describe, expect, it } from "vitest";
import type { Chip, Constellation } from "../bundle/types";
import { candidates, deriveAliases } from "./aliases";
import { chipMatch, indexChips, parseQuery } from "./matcher";

const settings = { minLength: 4, dominance: 3, minGoals: 3 };

const player = (text: string, value: number, count: number): Chip => ({ text, field: "player", value, count });

const chips: Chip[] = [
  player("Lionel Andrés Messi Cuccittini", 1, 749),
  player("Cristiano Ronaldo dos Santos Aveiro", 2, 71),
  player("Ronaldo de Assis Moreira", 3, 55),
  player("Neymar da Silva Santos Junior", 4, 142),
  player("Andrés Iniesta Luján", 5, 92),
  player("Harry Kane", 6, 46),
  player("Eunan O''Kane", 7, 1),
  player("Jamie Vardy", 8, 2),
  player("Shane Long", 9, 12),
  player("David Villa Sánchez", 10, 47),
  player("Ivan Volley", 11, 9),
  { text: "Aston Villa", field: "team", value: 1, count: 30 },
  { text: "Premier League", field: "competition", value: 0, count: 900 },
];
const constellations: Constellation[] = [
  { id: 0, name: "Corner Headers", blurb: "", size: 100, centroid: [0, 0, 0], medoid: 0 },
];
const aliases = deriveAliases(chips, constellations, settings);
const owner = (alias: string): string | undefined => aliases.find((a) => a.folded === alias)?.chip.text;
const index = indexChips(chips, aliases);

describe("candidates", () => {
  it("takes long name words and first-word pairs, skipping particles and suffixes", () => {
    const c = candidates("Neymar da Silva Santos Júnior", 4);
    expect(c).toEqual(expect.arrayContaining(["neymar", "silva", "santos", "neymar silva", "neymar santos"]));
    expect(c).not.toContain("da");
    expect(c).not.toContain("junior");
    expect(c).not.toContain("neymar junior");
    expect(c).not.toContain("neymar da");
  });

  it("skips words shorter than the minimum", () => {
    expect(candidates("Kun Agüero", 4)).toEqual(["aguero", "kun aguero"]);
  });
});

describe("deriveAliases", () => {
  it("names the clear leader of a word or a pair", () => {
    expect(owner("messi")).toBe("Lionel Andrés Messi Cuccittini");
    expect(owner("neymar")).toBe("Neymar da Silva Santos Junior");
    expect(owner("cristiano ronaldo")).toBe("Cristiano Ronaldo dos Santos Aveiro");
    expect(owner("kane")).toBe("Harry Kane");
  });

  it("drops a word two players share without a clear leader", () => {
    // 71 against 55 goals is well under the 3x lead.
    expect(owner("ronaldo")).toBeUndefined();
    expect(owner("santos")).toBeUndefined();
    // 142 against 71 clears a looser lead; "ronaldo" stays out, it is Ronaldinho's given name.
    const loose = deriveAliases(chips, constellations, { ...settings, dominance: 1.5 });
    expect(loose.find((a) => a.folded === "santos")?.chip.value).toBe(4);
    expect(loose.find((a) => a.folded === "ronaldo")).toBeUndefined();
  });

  it("needs a minimum of goals", () => {
    expect(owner("vardy")).toBeUndefined();
  });

  it("keeps a middle name that another scorer goes by for that scorer", () => {
    // Messi leads "andres" 749 to 92, but Andrés is Iniesta's given name.
    expect(owner("andres")).toBeUndefined();
    expect(owner("andres iniesta")).toBe("Andrés Iniesta Luján");
  });

  it("never takes keywords, team or constellation words, or common words", () => {
    expect(owner("volley")).toBeUndefined();
    expect(owner("villa")).toBeUndefined();
    expect(owner("long")).toBeUndefined();
    expect(aliases.some((a) => a.folded === "premier league" || a.folded === "corner headers")).toBe(false);
    expect(parseQuery("volley", index).chips).toEqual([]);
  });

  it("lists pairs before single words", () => {
    const lengths = aliases.map((a) => a.folded.length);
    expect(lengths).toEqual([...lengths].sort((a, b) => b - a));
  });
});

describe("parseQuery with aliases", () => {
  it("turns a short name into the player's chip and keeps the rest", () => {
    const q = parseQuery("messi free kick", index);
    expect(q.chips.map((c) => c.text)).toEqual(["Lionel Andrés Messi Cuccittini"]);
    expect(q.remainder).toBe("free kick");
    expect(parseQuery("cristiano ronaldo header", index).chips.map((c) => c.value)).toEqual([2]);
    expect(parseQuery("ronaldo", index).chips).toEqual([]);
  });

  it("gives full names priority over aliases", () => {
    // "Ronaldo de Assis Moreira" is taken whole, so "ronaldo" inside it is never looked at.
    const q = parseQuery("Ronaldo de Assis Moreira and messi", index);
    expect(q.chips.map((c) => c.value)).toEqual([3, 1]);
    expect(q.remainder).toBe("");
  });

  it("finds the words that named a chip, for removing its pill", () => {
    const messi = chips[0]!;
    expect(chipMatch("Messi free kick", messi, index)).toBe("Messi");
    expect(chipMatch("lionel andres messi cuccittini goals", messi, index)).toBe("lionel andres messi cuccittini");
    expect(chipMatch("free kick", messi, index)).toBeNull();
  });
});

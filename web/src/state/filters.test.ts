import { describe, expect, it } from "vitest";
import type { Chip, GoalColumns } from "../bundle/types";
import { allowedMask, hasActiveFilters, litMask, rowMatchesChips } from "./filters";

const goals = {
  competition: [0, 0, 1, 1],
  season: [0, 1, 0, 1],
  team: [0, 1, 0, 2],
  opponent: [1, 0, 2, 0],
  player: [5, 6, 7, 8],
  assister: [6, -1, 5, -1],
  stage: [0, 0, 0, 0],
  technique: [0, 1, 0, 1],
  body_part: [0, 0, 0, 0],
  play_pattern: [0, 0, 1, 1],
  shot_type: [0, 0, 0, 0],
  minute: [1, 2, 3, 4],
  xg: [0.1, 0.2, 0.3, 0.4],
  is_penalty: [false, false, false, false],
} satisfies GoalColumns;

const chip = (field: Chip["field"], value: number): Chip => ({ text: "x", field, value, count: 1 });

describe("filters", () => {
  it("ANDs fields together", () => {
    expect([...allowedMask(goals, 4, { competition: 1 })]).toEqual([0, 0, 1, 1]);
    expect([...allowedMask(goals, 4, { competition: 1, technique: 1 })]).toEqual([0, 0, 0, 1]);
    expect([...allowedMask(goals, 4, {})]).toEqual([1, 1, 1, 1]);
  });

  it("matches a player as scorer or assister", () => {
    expect([...allowedMask(goals, 4, { player: 5 })]).toEqual([1, 0, 1, 0]);
  });

  it("ORs chips of one field and ANDs across fields", () => {
    expect(rowMatchesChips(goals, [chip("team", 1), chip("team", 2)], 3)).toBe(true);
    expect(rowMatchesChips(goals, [chip("team", 0), chip("competition", 1)], 0)).toBe(false);
    expect([...allowedMask(goals, 4, {}, [chip("team", 0), chip("competition", 1)])]).toEqual([0, 0, 1, 0]);
  });

  it("narrows lit stars to search results that pass the filters", () => {
    const allowed = Uint8Array.from([1, 0, 1, 1]);
    expect([...litMask(allowed, null)]).toEqual([1, 0, 1, 1]);
    expect([...litMask(allowed, [1, 2])]).toEqual([0, 0, 1, 0]);
  });

  it("reports active filters", () => {
    expect(hasActiveFilters({})).toBe(false);
    expect(hasActiveFilters({ season: 0 })).toBe(true);
  });
});

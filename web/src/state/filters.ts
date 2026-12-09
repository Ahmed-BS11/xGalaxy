/**
 * Filter and search-result masks over bundle rows.
 *
 * Filters never remove stars: a row that fails them is drawn at 10% alpha. The
 * mask is a Uint8Array so the scene can copy it straight into a vertex attribute.
 */
import type { Chip, GoalColumns } from "../bundle/types";

export const FILTER_FIELDS = ["competition", "season", "team", "player", "technique", "play_pattern"] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** One selected vocab index per field; absent = no constraint. */
export type Filters = Partial<Record<FilterField, number>>;

/** Whether a row matches a single field constraint. A player matches as scorer or assister. */
function fieldMatches(goals: GoalColumns, field: FilterField, value: number, row: number): boolean {
  if (field === "player") return goals.player[row] === value || goals.assister[row] === value;
  return goals[field][row] === value;
}

export function rowPassesFilters(goals: GoalColumns, filters: Filters, row: number): boolean {
  for (const field of FILTER_FIELDS) {
    const value = filters[field];
    if (value !== undefined && !fieldMatches(goals, field, value, row)) return false;
  }
  return true;
}

/**
 * Whether a row matches the search chips: chips of one field are alternatives
 * (OR), different fields must all match (AND), following names.json semantics.
 */
export function rowMatchesChips(goals: GoalColumns, chips: readonly Chip[], row: number): boolean {
  const byField = new Map<Chip["field"], number[]>();
  for (const c of chips) byField.set(c.field, [...(byField.get(c.field) ?? []), c.value]);
  for (const [field, values] of byField) {
    if (!values.some((v) => fieldMatches(goals, field, v, row))) return false;
  }
  return true;
}

/** Rows that pass the filters and chips, as a 0/1 mask. */
export function allowedMask(goals: GoalColumns, n: number, filters: Filters, chips: readonly Chip[] = []): Uint8Array {
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    mask[i] = rowPassesFilters(goals, filters, i) && rowMatchesChips(goals, chips, i) ? 1 : 0;
  }
  return mask;
}

/** Stars drawn at full brightness: allowed rows, narrowed to the search results when there are any. */
export function litMask(allowed: Uint8Array, results: readonly number[] | null): Uint8Array {
  if (results === null) return allowed;
  const lit = new Uint8Array(allowed.length);
  for (const r of results) if (allowed[r]) lit[r] = 1;
  return lit;
}

export function hasActiveFilters(filters: Filters): boolean {
  return FILTER_FIELDS.some((f) => filters[f] !== undefined);
}

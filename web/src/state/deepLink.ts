/**
 * Deep links: `?goal=<goal id>&view=<neighbour view>` restores a selection.
 *
 * Query parameters (not paths) keep the static host free of SPA rewrites.
 */
import { NEIGHBOR_VIEWS, type NeighborView } from "../bundle/types";

export interface LinkState {
  goalId: string | null;
  view: NeighborView | null;
}

export function parseLink(search: string): LinkState {
  const p = new URLSearchParams(search);
  const v = p.get("view");
  return {
    goalId: p.get("goal"),
    view: v && (NEIGHBOR_VIEWS as readonly string[]).includes(v) ? (v as NeighborView) : null,
  };
}

/** The query string for a state, keeping unrelated parameters (e.g. dev flags). */
export function formatLink(search: string, state: LinkState): string {
  const p = new URLSearchParams(search);
  p.delete("goal");
  p.delete("view");
  if (state.goalId) {
    p.set("goal", state.goalId);
    if (state.view) p.set("view", state.view);
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

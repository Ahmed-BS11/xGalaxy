/**
 * Fetch a goal's detail (card, chain, freeze frame) from its lazy shard.
 */
import { useEffect, useState } from "react";
import type { GoalDetail } from "../bundle/types";
import { useApp } from "../state/store";

export interface GoalState {
  goal: GoalDetail | null;
  error: string | null;
}

export function useGoal(row: number | null, delayMs = 0): GoalState {
  const client = useApp((s) => s.client);
  const [state, setState] = useState<GoalState & { row: number | null }>({ row: null, goal: null, error: null });
  useEffect(() => {
    if (row === null || !client) return;
    let live = true;
    const timer = setTimeout(() => {
      client
        .goal(row)
        .then((goal) => live && setState({ row, goal, error: null }))
        .catch((e: unknown) => live && setState({ row, goal: null, error: String(e) }));
    }, delayMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [row, client, delayMs]);
  // Never show a previous goal's detail under a new row.
  return state.row === row ? state : { goal: null, error: null };
}

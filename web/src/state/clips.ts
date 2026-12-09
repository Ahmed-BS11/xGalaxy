/**
 * Curated clips (highlights.json) by row, shared by the star layer and the panels.
 *
 * highlights.json is a lazy bundle file: it is fetched once, right after the
 * initial load, so stars with a clip can be marked without counting it against
 * the initial-load budget. A failed fetch leaves the map empty: clips are an
 * extra, and every goal still has its replay.
 */
import { useEffect } from "react";
import { create } from "zustand";
import type { BundleClient } from "../bundle/loader";
import type { Highlight } from "../bundle/types";

interface ClipState {
  clips: Map<number, Highlight> | null;
  /** Rows whose clip the player refused to show here (owner-blocked, removed): not retried this session. */
  blocked: ReadonlySet<number>;
}

export const useClips = create<ClipState>()(() => ({ clips: null, blocked: new Set<number>() }));

export function markClipBlocked(row: number): void {
  useClips.setState((s) => (s.blocked.has(row) ? s : { blocked: new Set([...s.blocked, row]) }));
}

let requested: BundleClient | null = null;

/** Start the highlights fetch for this client once; later calls are no-ops. */
export function useLoadClips(client: BundleClient | null): void {
  useEffect(() => {
    if (!client || requested === client) return;
    requested = client;
    client
      .highlights()
      .then((clips) => useClips.setState({ clips }))
      .catch(() => {
        // Allow a retry on the next mount; the stars simply stay unmarked meanwhile.
        if (requested === client) requested = null;
      });
  }, [client]);
}

export function useClip(row: number | null): Highlight | null {
  return useClips((s) => (row !== null ? (s.clips?.get(row) ?? null) : null));
}

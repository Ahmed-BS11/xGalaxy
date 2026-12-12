/**
 * The semantic half of search, loaded in the background and never waited on.
 *
 * The embedding model (~110 MB, cached by the browser after the first visit)
 * and the int8 search vectors load together, either from the idle-time
 * prefetch or on the first search focus. Search shows keyword results at once
 * and re-ranks them here when this is ready; a failure only leaves those
 * results in place, so it is logged, not shown.
 */
import { create } from "zustand";
import type { BundleClient, SearchIndex } from "../bundle/loader";
import { loadEmbedder, type Embedder } from "./embedder";

export type SemanticStatus = "idle" | "loading" | "ready" | "failed";

export interface Semantic {
  embedder: Embedder;
  index: SearchIndex;
}

export const useSemantic = create<{ status: SemanticStatus }>()(() => ({ status: "idle" }));

let pending: Promise<Semantic> | null = null;

/** Start loading (once; a failed load may be retried) and resolve when ready. */
export function loadSemantic(client: BundleClient): Promise<Semantic> {
  if (!pending) {
    useSemantic.setState({ status: "loading" });
    const p = Promise.all([loadEmbedder(), client.search()]).then(([embedder, index]) => ({
      embedder,
      index,
    }));
    pending = p;
    p.then(
      () => useSemantic.setState({ status: "ready" }),
      (err: unknown) => {
        console.warn("Semantic search unavailable; keyword results stay.", err);
        if (pending === p) pending = null;
        useSemantic.setState({ status: "failed" });
      },
    );
  }
  return pending;
}

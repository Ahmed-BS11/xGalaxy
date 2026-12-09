/**
 * Derived per-row masks, memoized on the store fields they depend on.
 */
import { useMemo } from "react";
import { allowedMask, litMask } from "./filters";
import { useApp } from "./store";

/** Rows passing the sidebar filters and the search chips. */
export function useAllowed(): Uint8Array | null {
  const bundle = useApp((s) => s.bundle);
  const filters = useApp((s) => s.filters);
  const chips = useApp((s) => s.search.chips);
  return useMemo(
    () => (bundle ? allowedMask(bundle.meta.goals, bundle.manifest.n_goals, filters, chips) : null),
    [bundle, filters, chips],
  );
}

/** Rows drawn at full brightness. */
export function useLit(): Uint8Array | null {
  const allowed = useAllowed();
  const results = useApp((s) => s.search.results);
  return useMemo(() => (allowed ? litMask(allowed, results) : null), [allowed, results]);
}

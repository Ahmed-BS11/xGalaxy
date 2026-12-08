"""Exact cosine k-nearest neighbours.

At a few thousand goals an exact search is fast and, unlike approximate
indexes, fully deterministic, which the reproducible export needs. Ties are
broken by row order so reruns give the same lists.
"""

from __future__ import annotations

import numpy as np

# Rows per similarity block: bounds memory at chunk x n float64 values.
_CHUNK = 1024


def cosine_knn(vectors: np.ndarray, k: int, present: np.ndarray | None = None) -> np.ndarray:
    """(n, k') int64 neighbour rows (k' = min(k, candidates - 1)), nearest first.

    `vectors` must have unit (or zero) rows. Only rows flagged in `present` take
    part, as queries and as candidates; other rows get -1 throughout.
    """
    n = vectors.shape[0]
    present = np.ones(n, dtype=bool) if present is None else present
    candidates = np.flatnonzero(present)
    kk = max(0, min(k, len(candidates) - 1))
    out = np.full((n, kk), -1, dtype=np.int64)
    if kk == 0:
        return out
    # float64 so the BLAS path cannot reorder near-ties between runs.
    base = vectors[candidates].astype(np.float64)
    for start in range(0, len(candidates), _CHUNK):
        rows = candidates[start : start + _CHUNK]
        sims = base[start : start + _CHUNK] @ base.T
        sims[np.arange(len(rows)), np.arange(start, start + len(rows))] = -np.inf
        # Stable sort on -similarity: equal scores keep candidate (row) order.
        order = np.argsort(-sims, axis=1, kind="stable")[:, :kk]
        out[rows] = candidates[order]
    return out


def neighbor_similarities(vectors: np.ndarray, neighbors: np.ndarray) -> np.ndarray:
    """Cosine similarity of each goal to each of its neighbours (NaN where -1)."""
    sims = np.full(neighbors.shape, np.nan, dtype=np.float64)
    valid = neighbors >= 0
    rows = np.nonzero(valid)[0]
    sims[valid] = np.einsum(
        "ij,ij->i",
        vectors[rows].astype(np.float64),
        vectors[neighbors[valid]].astype(np.float64),
    )
    return sims

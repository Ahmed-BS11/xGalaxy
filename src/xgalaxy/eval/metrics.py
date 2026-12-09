"""Neighbour agreement and cluster quality against the eval labels.

Agreement@k asks, per goal, what share of its k nearest neighbours has the same
label value; it is averaged over the goals with each value, then macro-averaged
over values so rare techniques weigh as much as "Normal". The random baseline
is the same quantity for neighbours drawn uniformly from the other goals, which
for a value held by n_v of n goals is (n_v - 1) / (n - 1).

Cluster quality is the NMI between HDBSCAN clusters and each label. Noise
points (-1) are left out of the NMI, since they belong to no cluster, and the
noise share is reported next to it so that a clustering cannot look good by
discarding hard goals. A shuffled-cluster NMI (same cluster sizes, seeded
permutation) shows the score chance alone gives.
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np
import polars as pl
from sklearn.metrics import normalized_mutual_info_score

NOISE = -1


def encode(values: Sequence[object]) -> np.ndarray:
    """Integer codes for label values (sorted, so the codes are stable)."""
    vocab = {v: i for i, v in enumerate(sorted(set(values), key=str))}
    return np.array([vocab[v] for v in values], dtype=np.int64)


def neighbour_matrix(
    neighbours: pl.DataFrame, goal_ids: Sequence[str], view: str, k: int
) -> np.ndarray:
    """(n, k) row indices of each goal's first k neighbours in `view`; -1 pads missing ones.

    `neighbours` has the gold/neighbors.parquet columns. Neighbours outside
    `goal_ids` are dropped.
    """
    index = {g: i for i, g in enumerate(goal_ids)}
    rows = neighbours.filter((pl.col("view") == view) & (pl.col("rank") < k))
    out = np.full((len(goal_ids), k), -1, dtype=np.int64)
    for goal_id, rank, nbr in rows.select("goal_id", "rank", "neighbor_id").iter_rows():
        i, j = index.get(goal_id), index.get(nbr)
        if i is not None and j is not None:
            out[i, rank] = j
    return out


def agreement_at_k(codes: np.ndarray, nbrs: np.ndarray) -> float:
    """Macro-averaged share of neighbours with the goal's label value.

    Goals without any neighbour are skipped; a value none of whose goals has a
    neighbour is left out of the macro average.
    """
    valid = nbrs >= 0
    same = (codes[np.where(valid, nbrs, 0)] == codes[:, None]) & valid
    counts = valid.sum(axis=1)
    has = counts > 0
    share = np.divide(same.sum(axis=1), counts, out=np.zeros(len(codes)), where=has)
    per_value = [share[(codes == v) & has].mean() for v in np.unique(codes[has])]
    return float(np.mean(per_value)) if per_value else 0.0


def share_same(codes: np.ndarray, nbrs: np.ndarray, rows: np.ndarray | None = None) -> float:
    """Micro share of neighbours with the goal's value, over `rows` (default all goals).

    Unlike `agreement_at_k`, this is not balanced over values: it answers "how many
    neighbours come from the same team", where the many small values would otherwise
    each weigh as much as the large ones.
    """
    nbrs = nbrs if rows is None else nbrs[rows]
    own = codes if rows is None else codes[rows]
    valid = nbrs >= 0
    if not valid.any():
        return 0.0
    same = (codes[np.where(valid, nbrs, 0)] == own[:, None]) & valid
    return float(same.sum() / valid.sum())


def random_share(codes: np.ndarray, rows: np.ndarray | None = None) -> float:
    """Expected `share_same` for uniformly random neighbours."""
    n = len(codes)
    if n < 2:
        return 0.0
    _, counts = np.unique(codes, return_counts=True)
    size = dict(zip(np.unique(codes).tolist(), counts.tolist(), strict=True))
    own = codes if rows is None else codes[rows]
    if len(own) == 0:
        return 0.0
    return float(np.mean([(size[c] - 1) / (n - 1) for c in own.tolist()]))


def random_agreement(codes: np.ndarray) -> float:
    """Expected macro agreement for uniformly random neighbours (the label prior)."""
    n = len(codes)
    if n < 2:
        return 0.0
    _, counts = np.unique(codes, return_counts=True)
    return float(np.mean((counts - 1) / (n - 1)))


def cluster_nmi(clusters: np.ndarray, codes: np.ndarray) -> float:
    """NMI between clusters and label codes over the non-noise goals."""
    keep = clusters != NOISE
    if keep.sum() < 2:
        return 0.0
    return float(normalized_mutual_info_score(codes[keep], clusters[keep]))


def shuffled_nmi(clusters: np.ndarray, codes: np.ndarray, seed: int) -> float:
    """`cluster_nmi` after a seeded shuffle of the cluster labels among clustered goals."""
    shuffled = clusters.copy()
    keep = np.flatnonzero(clusters != NOISE)
    shuffled[keep] = np.random.default_rng(seed).permutation(clusters[keep])
    return cluster_nmi(shuffled, codes)


def noise_share(clusters: np.ndarray) -> float:
    return float((clusters == NOISE).mean()) if len(clusters) else 0.0

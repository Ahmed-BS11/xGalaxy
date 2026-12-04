"""3D star layout and density clusters from the fused vectors.

Two separate UMAP runs: a 3D one that only places the stars, and a 10-D one
that keeps more of the neighbourhood structure for HDBSCAN, so clusters are not
an artefact of squeezing everything into three dimensions.

Determinism: with `random_state` set, umap-learn runs its optimisation on one
thread (it overrides `n_jobs` itself); `n_jobs=1` is passed explicitly so that
choice is visible here and the parallelism warning stays quiet.
"""

from __future__ import annotations

import logging
import warnings

import numpy as np
from sklearn.cluster import HDBSCAN

from xgalaxy.config import Config

logger = logging.getLogger(__name__)


def umap_embed(
    vectors: np.ndarray,
    n_components: int,
    n_neighbors: int,
    min_dist: float,
    metric: str,
    seed: int,
    legacy_pipeline: bool,
) -> np.ndarray:
    """Seeded UMAP; parameters are clamped so tiny inputs (test fixtures) still work."""
    import umap  # lazy: numba compilation makes the import slow

    n = vectors.shape[0]
    if n < 3:
        # UMAP needs a neighbour graph; place 0-2 points on the first axis instead.
        out = np.zeros((n, n_components))
        out[:, 0] = np.arange(n, dtype=float)
        return out
    # Spectral init needs more points than dimensions; fall back to a random init.
    init = "spectral" if n > n_components + 1 else "random"
    reducer = umap.UMAP(
        n_components=n_components,
        n_neighbors=min(n_neighbors, n - 1),
        min_dist=min_dist,
        metric=metric,
        random_state=seed,
        n_jobs=1,
        init=init,
        compatibility_layout=legacy_pipeline,
    )
    with warnings.catch_warnings():
        # Small inputs trigger UMAP's "n_neighbors larger than the dataset" style notices.
        warnings.simplefilter("ignore", UserWarning)
        return np.asarray(reducer.fit_transform(vectors), dtype=np.float64)


def scale_to_sphere(points: np.ndarray, radius: float) -> np.ndarray:
    """Centre on the mean and scale so the farthest point sits at `radius`."""
    if points.shape[0] == 0:
        return points
    centred = points - points.mean(axis=0)
    peak = float(np.linalg.norm(centred, axis=1).max())
    return centred * (radius / peak) if peak > 0 else centred


def layout_3d(cfg: Config, fused: np.ndarray) -> np.ndarray:
    lay = cfg.layout
    raw = umap_embed(
        fused,
        lay.n_components,
        lay.n_neighbors,
        lay.min_dist,
        lay.metric,
        cfg.seed,
        lay.legacy_pipeline,
    )
    return scale_to_sphere(raw, lay.radius)


def cluster(cfg: Config, fused: np.ndarray) -> np.ndarray:
    """HDBSCAN labels on a 10-D UMAP of the fused vectors; -1 = noise."""
    cl = cfg.clustering
    n = fused.shape[0]
    if n < cl.min_cluster_size:
        logger.warning("clustering: %d goals < min_cluster_size; all noise", n)
        return np.full(n, -1, dtype=np.int64)
    space = umap_embed(
        fused,
        cl.umap_dims,
        cl.umap_n_neighbors,
        cl.umap_min_dist,
        cfg.layout.metric,
        cfg.seed,
        cfg.layout.legacy_pipeline,
    )
    labels = HDBSCAN(
        min_cluster_size=cl.min_cluster_size,
        min_samples=min(cl.min_samples, n) if cl.min_samples else None,
        max_cluster_size=cl.max_cluster_size,
        copy=True,  # never scribble on the UMAP output (and silences a sklearn notice)
    ).fit_predict(space)
    return relabel_by_size(np.asarray(labels, dtype=np.int64))


def relabel_by_size(labels: np.ndarray) -> np.ndarray:
    """Renumber clusters 0.. by size (largest first, ties by old id); noise stays -1."""
    ids, counts = np.unique(labels[labels >= 0], return_counts=True)
    order = sorted(zip(ids.tolist(), counts.tolist(), strict=True), key=lambda t: (-t[1], t[0]))
    mapping = {old: new for new, (old, _) in enumerate(order)}
    return np.array([mapping.get(int(v), -1) for v in labels], dtype=np.int64)

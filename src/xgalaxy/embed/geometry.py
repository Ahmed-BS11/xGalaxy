"""Geometry embedding view: how the ball travelled, as a unit vector per goal.

Combines the two feature blocks from `xgalaxy.features.geometry` (resampled
ball path, handcrafted scalars): standardize every column, weight the blocks,
project with PCA to `geometry.pca_dims` and L2-normalize. The result is written
to `gold/embeddings/geometry.parquet` through the shared view contract.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence

import numpy as np
import polars as pl
from sklearn.decomposition import PCA

from xgalaxy.config import Config
from xgalaxy.embed.base import (
    EmbeddingRow,
    EmbedOptions,
    embeddings_path,
    l2_normalize,
    write_embeddings,
)
from xgalaxy.features.geometry import GeometryFeatures, PitchSpec, build_features
from xgalaxy.transform import io
from xgalaxy.transform.gold import TABLE_FILES
from xgalaxy.transform.schemas import Goal, GoalChainEvent, GoalFreezePlayer

logger = logging.getLogger(__name__)

NAME = "geometry"


def standardize(block: np.ndarray) -> np.ndarray:
    """Z-score every column; constant columns become 0 instead of NaN."""
    std = block.std(axis=0)
    return (block - block.mean(axis=0)) / np.where(std == 0, 1.0, std)


def combine_blocks(
    path: np.ndarray,
    scalars: np.ndarray,
    path_weight: float,
    scalar_weight: float,
    pca_dims: int,
    seed: int,
) -> np.ndarray:
    """Standardized, block-weighted, PCA-reduced, L2-normalized vectors.

    After standardization a block of d columns carries total variance d, so the
    64-column path block would outweigh the ~20 scalars about 3:1 by sheer size.
    Scaling each block by sqrt(weight / d) gives it total variance equal to its
    weight, so `path_weight` / `scalar_weight` are the blocks' true shares of
    the variance PCA sees, whatever their widths.

    The output always has `pca_dims` columns: with fewer goals or features than
    that (e.g. a small fixture), PCA keeps what it can and the rest is zero-padded,
    which leaves cosine similarities unchanged.
    """
    n = path.shape[0]
    if n == 0:
        return np.zeros((0, pca_dims))
    blocks = [
        standardize(path) * np.sqrt(path_weight / path.shape[1]),
        standardize(scalars) * np.sqrt(scalar_weight / scalars.shape[1]),
    ]
    x = np.hstack(blocks)
    k = min(pca_dims, n, x.shape[1])
    # Full SVD is exact and deterministic; random_state pins any solver randomness.
    reduced = PCA(n_components=k, svd_solver="full", random_state=seed).fit_transform(x)
    out = np.zeros((n, pca_dims))
    out[:, :k] = reduced
    return l2_normalize(out)


class GeometryView:
    """The `View` for ball geometry; needs the gold chain and freeze tables."""

    name = NAME

    def __init__(self, cfg: Config, chain: pl.DataFrame, freeze: pl.DataFrame) -> None:
        self._cfg = cfg
        self._chain = chain
        self._freeze = freeze
        self._index: dict[str, int] = {}
        self._vectors = np.zeros((0, cfg.geometry.pca_dims))

    def features(self, goals: pl.DataFrame) -> GeometryFeatures:
        ex, geo = self._cfg.extraction, self._cfg.geometry
        pitch = PitchSpec(
            length=ex.pitch_length, width=ex.pitch_width, cutback_min_x=geo.cutback_min_x
        )
        return build_features(goals, self._chain, self._freeze, pitch, geo.path_points)

    def fit(self, goals: pl.DataFrame) -> None:
        geo = self._cfg.geometry
        feats = self.features(goals)
        self._vectors = combine_blocks(
            feats.path,
            feats.scalars,
            geo.path_weight,
            geo.scalar_weight,
            geo.pca_dims,
            self._cfg.seed,
        )
        self._index = {goal_id: i for i, goal_id in enumerate(feats.goal_ids)}

    def embed(self, goal_ids: Sequence[str]) -> np.ndarray | None:
        missing = [g for g in goal_ids if g not in self._index]
        if missing:
            raise KeyError(f"geometry view was not fitted on {len(missing)} goal(s)")
        return self._vectors[[self._index[g] for g in goal_ids]]


def load_inputs(cfg: Config) -> tuple[pl.DataFrame, pl.DataFrame, pl.DataFrame]:
    """Gold goals (sorted by goal_id for a stable order), chain and freeze tables."""
    gold = io.layer_dir(cfg, "gold")
    goals = io.read_table(gold / TABLE_FILES["goals"], Goal, validate=False).sort("goal_id")
    chain = io.read_table(gold / TABLE_FILES["goal_chain"], GoalChainEvent, validate=False)
    freeze = io.read_table(gold / TABLE_FILES["goal_freeze"], GoalFreezePlayer, validate=False)
    return goals, chain, freeze


def _up_to_date(cfg: Config, goal_ids: Sequence[str]) -> bool:
    """The stored file has this version and exactly these goals."""
    path = embeddings_path(cfg, NAME)
    if not path.exists():
        return False
    stored = pl.read_parquet(path, columns=list(EmbeddingRow.model_fields))
    versions = set(stored["version"].unique().to_list())
    return versions == {cfg.geometry.version} and set(stored["goal_id"]) == set(goal_ids)


def run(cfg: Config, opts: EmbedOptions) -> None:
    """Fit the geometry view on gold goals and write `geometry.parquet`.

    `opts.limit` keeps the first N goals (by goal_id) for fast iteration: the
    PCA is then fitted on that subset only. A run is skipped when the stored
    file already holds this version for exactly the selected goals.
    """
    goals, chain, freeze = load_inputs(cfg)
    if opts.limit is not None:
        goals = goals.head(opts.limit)
    goal_ids = goals["goal_id"].to_list()
    if not opts.force and _up_to_date(cfg, goal_ids):
        logger.info(
            "geometry %s is up to date for %d goals; skipping", cfg.geometry.version, len(goal_ids)
        )
        return
    view = GeometryView(cfg, chain, freeze)
    view.fit(goals)
    vectors = view.embed(goal_ids)
    assert vectors is not None  # GeometryView always returns vectors
    if opts.dry_run:
        logger.info("dry run: %d geometry vectors of dim %d not written", *vectors.shape)
        return
    write_embeddings(cfg, NAME, goal_ids, vectors, cfg.geometry.version)

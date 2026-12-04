"""Shared contract of the embedding views.

Every view (geometry, semantic, visual) implements the `View` protocol and
stores its output as `gold/embeddings/{name}.parquet`: one `EmbeddingRow` per
goal with an L2-normalized vector and a version string. Fusion (M4) reads only
these files, so a view can be rebuilt or added without touching the others.
A view may be missing for some or all goals (`embed` returns None).
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from pathlib import Path
from typing import Protocol, runtime_checkable

import numpy as np
import polars as pl
from pydantic import BaseModel, ConfigDict

from xgalaxy.config import Config
from xgalaxy.transform import io

logger = logging.getLogger(__name__)

EMBEDDINGS_DIR = "embeddings"
# A vector counts as L2-normalized when its norm is within this distance of 1:
# float32 round trips through Parquet lose a little precision.
NORM_TOLERANCE = 1e-3


class EmbeddingRow(BaseModel):
    """One goal's vector in one view."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    goal_id: str
    vector: list[float]
    version: str


class EmbedOptions(BaseModel):
    """Stage flags passed from `xgalaxy embed` to every view runner."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    force: bool = False
    limit: int | None = None
    dry_run: bool = False


@runtime_checkable
class View(Protocol):
    """An embedding view: fit on the gold goals, then embed goals by id."""

    name: str

    def fit(self, goals: pl.DataFrame) -> None: ...

    def embed(self, goal_ids: Sequence[str]) -> np.ndarray | None: ...


class VisualView:
    """Placeholder for a footage-based view; v1 has no visual vectors."""

    name = "visual"

    def fit(self, goals: pl.DataFrame) -> None:
        return None

    def embed(self, goal_ids: Sequence[str]) -> np.ndarray | None:
        return None


def embeddings_path(cfg: Config, view: str) -> Path:
    """`gold/embeddings/{view}.parquet` under the configured data folder."""
    return io.layer_dir(cfg, "gold") / EMBEDDINGS_DIR / f"{view}.parquet"


def l2_normalize(vectors: np.ndarray) -> np.ndarray:
    """Row-wise L2 normalization; an all-zero row stays zero instead of NaN."""
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    return vectors / np.where(norms == 0, 1.0, norms)


def write_embeddings(
    cfg: Config, view: str, goal_ids: Sequence[str], vectors: np.ndarray, version: str
) -> Path:
    """Validate and write one view's vectors; rows must be unit length."""
    if vectors.ndim != 2 or vectors.shape[0] != len(goal_ids):
        raise ValueError(f"{view}: {len(goal_ids)} ids but vectors of shape {vectors.shape}")
    if len(set(goal_ids)) != len(goal_ids):
        raise ValueError(f"{view}: duplicate goal ids")
    norms = np.linalg.norm(vectors, axis=1)
    if vectors.size and not np.allclose(norms, 1.0, atol=NORM_TOLERANCE):
        raise ValueError(f"{view}: vectors are not L2-normalized")
    df = pl.DataFrame(
        {
            "goal_id": list(goal_ids),
            "vector": vectors.astype(np.float64).tolist(),
            "version": [version] * len(goal_ids),
        },
        schema=io.polars_schema(EmbeddingRow),
    )
    path = embeddings_path(cfg, view)
    io.write_table(df, path, EmbeddingRow)
    return path


def read_embeddings(cfg: Config, view: str) -> tuple[list[str], np.ndarray]:
    """Goal ids and the (n, d) float32 matrix of one view."""
    df = io.read_table(embeddings_path(cfg, view), EmbeddingRow, validate=False)
    ids = df["goal_id"].to_list()
    if not ids:
        return [], np.zeros((0, 0), dtype=np.float32)
    return ids, np.asarray(df["vector"].to_list(), dtype=np.float32)

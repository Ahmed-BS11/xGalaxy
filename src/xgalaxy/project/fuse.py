"""Fuse the embedding views into one vector per goal.

Each view's L2-normalized vector is multiplied by its weight (`fusion.weights`)
and the blocks are concatenated, then the result is re-normalized. A view that
is missing for a goal, or missing entirely, contributes a zero block, so the
semantic view can cover only part of the goals (or none yet) and a later run
picks up whatever exists then.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from xgalaxy.config import Config
from xgalaxy.embed.base import embeddings_path, l2_normalize, read_embeddings

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ViewMatrix:
    """One view aligned to a goal order: rows of goals without a vector are zero."""

    name: str
    vectors: np.ndarray  # (n_goals, d) float32, unit rows or zero rows
    present: np.ndarray  # (n_goals,) bool

    @property
    def coverage(self) -> int:
        return int(self.present.sum())


def load_view(cfg: Config, view: str, goal_ids: Sequence[str]) -> ViewMatrix | None:
    """Read one view and align it to `goal_ids`; None when the view was never built."""
    if not embeddings_path(cfg, view).exists():
        return None
    ids, matrix = read_embeddings(cfg, view)
    if not ids:
        return None
    position = {goal_id: i for i, goal_id in enumerate(goal_ids)}
    aligned = np.zeros((len(goal_ids), matrix.shape[1]), dtype=np.float32)
    present = np.zeros(len(goal_ids), dtype=bool)
    unknown = 0
    for source_row, goal_id in enumerate(ids):
        row = position.get(goal_id)
        if row is None:
            unknown += 1
            continue
        aligned[row] = matrix[source_row]
        present[row] = True
    if unknown:
        logger.warning("%s: %d vectors for goals not in gold; ignored", view, unknown)
    # Re-normalize defensively: float32 storage leaves norms a hair off 1.
    return ViewMatrix(view, l2_normalize(aligned).astype(np.float32), present)


def fuse(views: dict[str, ViewMatrix | None], weights: dict[str, float]) -> np.ndarray:
    """Weighted concatenation of the views, re-normalized; zero rows stay zero."""
    blocks = []
    for name, weight in sorted(weights.items()):
        view = views.get(name)
        if weight == 0:
            continue
        if view is None:
            # A zero block of any width changes neither norms nor cosines: skip it.
            logger.warning("fusion: view %s is missing; using a zero block", name)
            continue
        blocks.append(view.vectors * np.float32(weight))
    if not blocks:
        raise ValueError("fusion: no view with a non-zero weight has any vectors")
    return l2_normalize(np.concatenate(blocks, axis=1)).astype(np.float32)

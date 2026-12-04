"""Render attributes of each star: brightness from xG, size from the match stage.

Brightness = clip(1 - xG, stars.min_brightness, 1): the less likely the goal,
the brighter the star, and even a tap-in stays faintly visible. Knockout and
final goals are drawn slightly larger.
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

from xgalaxy.config import StarsConfig


def brightness(xg: np.ndarray, stars: StarsConfig) -> np.ndarray:
    return np.clip(1.0 - np.asarray(xg, dtype=np.float64), stars.min_brightness, 1.0)


def size(stages: Sequence[str], stars: StarsConfig) -> np.ndarray:
    league, finals = set(stars.league_stages), set(stars.final_stages)
    return np.array(
        [
            stars.final_size if s in finals else 1.0 if s in league else stars.knockout_size
            for s in stages
        ],
        dtype=np.float64,
    )

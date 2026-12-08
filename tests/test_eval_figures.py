"""Showcase neighbour plots on the fixture (offline, written to tmp_path)."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from xgalaxy.config import load_config
from xgalaxy.embed.base import EmbedOptions, l2_normalize
from xgalaxy.embed.geometry import load_inputs, run
from xgalaxy.eval.figures import plot_showcase, top_neighbours
from xgalaxy.transform.gold import build_gold

FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"
MAX_PNG_BYTES = 200_000


def test_top_neighbours_ranks_by_cosine_and_skips_the_query() -> None:
    ids = ["q", "far", "near", "tie-b", "tie-a"]
    vectors = l2_normalize(np.array([[1.0, 0.0], [-1.0, 0.0], [1.0, 0.1], [0.0, 1.0], [0.0, 1.0]]))
    result = top_neighbours(ids, vectors, "q", 3)
    assert [g for g, _ in result] == ["near", "tie-a", "tie-b"]
    assert result[0][1] == pytest.approx(float(vectors[2] @ vectors[0]))
    with pytest.raises(KeyError):
        top_neighbours(ids, vectors, "missing", 3)


def test_plot_showcase_on_the_fixture(tmp_path: Path) -> None:
    data = tmp_path / "data"
    base = load_config(overrides={"paths.data_dir": str(data)})
    build_gold(base, FIXTURE)
    run(base, EmbedOptions())
    goals, _, _ = load_inputs(base)
    showcase = goals["goal_id"].to_list()[:2]
    cfg = load_config(
        overrides={
            "paths.data_dir": str(data),
            "eval.showcase_goal_ids": f"[{', '.join(showcase)}]",
            "eval.showcase_neighbours": "3",
        }
    )
    out = tmp_path / "figures"
    written = plot_showcase(cfg, out)
    assert [p.name for p in written] == [
        f"showcase_{n}_{goal_id}.png" for n, goal_id in enumerate(showcase, start=1)
    ]
    for path in written:
        assert path.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
        assert path.stat().st_size < MAX_PNG_BYTES

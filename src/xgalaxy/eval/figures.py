"""Pitch plots of showcase goals and their nearest geometry neighbours.

For every id in `eval.showcase_goal_ids` this draws the goal's ball path and the
paths of its top `eval.showcase_neighbours` neighbours by cosine similarity in
the geometry view, and saves one small PNG per goal under `eval/figures/`. The
figures are a visual sanity check of the view: neighbours should look like the
same kind of move.

Run with `uv run python -m xgalaxy.eval.figures [--set key=value ...]`.
"""

from __future__ import annotations

import argparse
import logging
from collections.abc import Sequence
from pathlib import Path

import numpy as np
import polars as pl
from matplotlib.axes import Axes
from matplotlib.figure import Figure
from matplotlib.lines import Line2D
from matplotlib.patches import Arc, Circle, Rectangle

from xgalaxy.config import Config, load_config, parse_overrides
from xgalaxy.embed.base import read_embeddings
from xgalaxy.features.geometry import ChainStep, path_points
from xgalaxy.transform import io
from xgalaxy.transform.gold import TABLE_FILES
from xgalaxy.transform.schemas import Goal, GoalChainEvent

logger = logging.getLogger(__name__)

FIGURES_DIR = "figures"
# Neighbour colours: a colour-blind-safe qualitative set (Okabe-Ito), query in black.
NEIGHBOUR_COLOURS = ("#E69F00", "#56B4E9", "#009E73", "#CC79A7", "#D55E00", "#0072B2")
LINE_COLOUR = "#9a9a9a"


def top_neighbours(
    goal_ids: Sequence[str], vectors: np.ndarray, query_id: str, k: int
) -> list[tuple[str, float]]:
    """The `k` most cosine-similar goals to `query_id` (itself excluded), best first.

    Vectors are unit length, so the dot product is the cosine. Ties break by
    goal id to keep the output deterministic.
    """
    index = {g: i for i, g in enumerate(goal_ids)}
    if query_id not in index:
        raise KeyError(f"{query_id} has no geometry vector")
    sims = vectors @ vectors[index[query_id]]
    order = sorted(
        (i for i in range(len(goal_ids)) if i != index[query_id]),
        key=lambda i: (-float(sims[i]), goal_ids[i]),
    )
    return [(goal_ids[i], float(sims[i])) for i in order[:k]]


def draw_pitch(ax: Axes, length: float, width: float) -> None:
    """StatsBomb-coordinate pitch outline (y grows downward, as in the data)."""
    style = {"color": LINE_COLOUR, "linewidth": 0.8, "fill": False}
    ax.add_patch(Rectangle((0, 0), length, width, **style))
    ax.plot([length / 2, length / 2], [0, width], color=LINE_COLOUR, linewidth=0.8)
    ax.add_patch(Circle((length / 2, width / 2), 10, **style))
    # Penalty and six-yard boxes in StatsBomb units (18 / 6 deep, 44 / 20 wide).
    for depth, half in ((18, 22), (6, 10)):
        ax.add_patch(Rectangle((0, width / 2 - half), depth, 2 * half, **style))
        ax.add_patch(Rectangle((length - depth, width / 2 - half), depth, 2 * half, **style))
    ax.add_patch(Arc((length - 12, width / 2), 20, 20, theta1=127, theta2=233, **style))
    ax.add_patch(Arc((12, width / 2), 20, 20, theta1=-53, theta2=53, **style))
    ax.set_xlim(-2, length + 2)
    ax.set_ylim(width + 2, -2)
    ax.set_aspect("equal")
    ax.axis("off")


def _steps(chain: pl.DataFrame, goal_id: str) -> list[ChainStep]:
    rows = chain.filter(pl.col("goal_id") == goal_id).sort("seq")
    return [
        ChainStep(r["event_type"], r["x0"], r["y0"], r["x1"], r["y1"], r["t_offset_s"])
        for r in rows.iter_rows(named=True)
    ]


def _label(goal: dict[str, object]) -> str:
    return (
        f"{goal['player']} ({goal['team']} v {goal['opponent']}, "
        f"{goal['competition']} {goal['season']}, {goal['minute']}')"
    )


def _draw_path(ax: Axes, steps: list[ChainStep], colour: str, width: float, z: int) -> None:
    pts = path_points(steps)
    ax.plot(pts[:, 0], pts[:, 1], color=colour, linewidth=width, alpha=0.9, zorder=z)
    ax.scatter(pts[0, 0], pts[0, 1], s=12, color=colour, zorder=z)
    shot = steps[-1]
    ax.scatter(shot.x0, shot.y0, s=40, marker="*", color=colour, zorder=z + 1)


def plot_showcase(
    cfg: Config, out_dir: Path | None = None, only: set[str] | None = None
) -> list[Path]:
    """Write one neighbour plot per showcase goal; returns the PNG paths.

    `only` restricts the plots to those goal ids; file numbers keep each goal's
    position in `eval.showcase_goal_ids`, so names stay stable.
    """
    out = out_dir or cfg.resolve(cfg.paths.eval_dir) / FIGURES_DIR
    out.mkdir(parents=True, exist_ok=True)
    gold = io.layer_dir(cfg, "gold")
    goals = io.read_table(gold / TABLE_FILES["goals"], Goal, validate=False)
    chain = io.read_table(gold / TABLE_FILES["goal_chain"], GoalChainEvent, validate=False)
    by_id = {g["goal_id"]: g for g in goals.iter_rows(named=True)}
    ids, vectors = read_embeddings(cfg, "geometry")
    ex, ev = cfg.extraction, cfg.eval
    written: list[Path] = []
    for n, goal_id in enumerate(ev.showcase_goal_ids, start=1):
        if only is not None and goal_id not in only:
            continue
        neighbours = top_neighbours(ids, vectors, goal_id, ev.showcase_neighbours)
        fig = Figure(figsize=(7.0, 5.8))
        ax = fig.add_axes((0.02, 0.26, 0.96, 0.66))
        draw_pitch(ax, ex.pitch_length, ex.pitch_width)
        handles = []
        for (nid, sim), colour in zip(neighbours, NEIGHBOUR_COLOURS, strict=False):
            _draw_path(ax, _steps(chain, nid), colour, 1.2, 2)
            handles.append((colour, f"{sim:.2f}  {_label(by_id[nid])}"))
        _draw_path(ax, _steps(chain, goal_id), "black", 2.4, 4)
        ax.set_title(_label(by_id[goal_id]), fontsize=9)
        fig.legend(
            [Line2D([], [], color=c, linewidth=2) for c in ("black", *(c for c, _ in handles))],
            ["showcase goal", *(text for _, text in handles)],
            loc="lower center",
            fontsize=7,
            frameon=False,
            title=f"top {len(handles)} geometry neighbours (cosine)",
            title_fontsize=7,
        )
        path = out / f"showcase_{n}_{goal_id}.png"
        fig.savefig(path, dpi=ev.figure_dpi)
        logger.info("wrote %s", path)
        written.append(path)
    return written


def main(argv: Sequence[str] | None = None) -> None:  # pragma: no cover - thin entry point
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--set", dest="overrides", action="append", default=[])
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    plot_showcase(load_config(overrides=parse_overrides(args.overrides)))


if __name__ == "__main__":
    main()

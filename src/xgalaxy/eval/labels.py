"""How each goal was scored: the eval labels, from gold only.

Four StatsBomb fields (technique, body part, play pattern, shot type) plus five
derived flags (long range, team move, solo run, cutback, header). None of them
is fed to the geometry view; the eval asks whether neighbouring stars share
them anyway.

Distances: gold coordinates are StatsBomb pitch units (120 x 80), which are
yards; `eval.metres_per_unit` converts them so thresholds read in metres.
"""

from __future__ import annotations

import logging

import polars as pl

from xgalaxy.config import Config
from xgalaxy.transform import io
from xgalaxy.transform.gold import TABLE_FILES
from xgalaxy.transform.schemas import Goal, GoalChainEvent

logger = logging.getLogger(__name__)

STATSBOMB_LABELS: tuple[str, ...] = ("technique", "body_part", "play_pattern", "shot_type")
DERIVED_LABELS: tuple[str, ...] = ("long_range", "team_move", "solo_run", "cutback", "header")
LABELS: tuple[str, ...] = STATSBOMB_LABELS + DERIVED_LABELS

# Dribble events carry no end location in gold (x1 = x0), so they add no distance;
# they still count as part of a solo run's touches.
RUN_EVENTS = ("Carry", "Dribble")


def _metres(cfg: Config, dx: pl.Expr, dy: pl.Expr) -> pl.Expr:
    return (dx.pow(2) + dy.pow(2)).sqrt() * cfg.eval.metres_per_unit


def derive_labels(cfg: Config, goals: pl.DataFrame, chain: pl.DataFrame) -> pl.DataFrame:
    """One row per goal: `goal_id`, the label columns and `shot_distance_m`, sorted by id.

    StatsBomb labels are strings; derived labels are booleans:
    - long_range: shot start more than `eval.long_range_m` from the goal centre.
    - team_move: at least `eval.team_move_min_passes` passes in the chain.
    - solo_run: the scorer's own carries and dribbles cover at least
      `eval.solo_run_min_m` and the chain has at most `eval.solo_run_max_passes`
      passes (the one that found the scorer).
    - cutback: a pass in the chain is flagged as a cut-back.
    - header: body part is Head.
    """
    ev, ex = cfg.eval, cfg.extraction
    scorers = goals.select("goal_id", pl.col("player").alias("_scorer"))
    run_len = _metres(cfg, pl.col("x1") - pl.col("x0"), pl.col("y1") - pl.col("y0"))
    per_goal = (
        chain.join(scorers, on="goal_id", how="inner")
        .group_by("goal_id")
        .agg(
            n_passes=(pl.col("event_type") == "Pass").sum(),
            solo_m=run_len.filter(
                pl.col("event_type").is_in(RUN_EVENTS) & (pl.col("player") == pl.col("_scorer"))
            ).sum(),
            cutback=pl.col("pass_cut_back").any(),
        )
    )
    dist = _metres(cfg, ex.pitch_length - pl.col("start_x"), ex.pitch_width / 2 - pl.col("start_y"))
    out = (
        goals.select("goal_id", *STATSBOMB_LABELS, "start_x", "start_y")
        .join(per_goal, on="goal_id", how="left")
        .with_columns(
            pl.col("n_passes").fill_null(0),
            pl.col("solo_m").fill_null(0.0),
            pl.col("cutback").fill_null(False),
            shot_distance_m=dist,
        )
        .with_columns(
            long_range=pl.col("shot_distance_m") > ev.long_range_m,
            team_move=pl.col("n_passes") >= ev.team_move_min_passes,
            solo_run=(pl.col("solo_m") >= ev.solo_run_min_m)
            & (pl.col("n_passes") <= ev.solo_run_max_passes),
            header=pl.col("body_part") == "Head",
        )
    )
    return out.select("goal_id", *LABELS, "shot_distance_m").sort("goal_id")


def load_labels(cfg: Config) -> pl.DataFrame:
    """`derive_labels` on the gold goals and goal chains."""
    gold = io.layer_dir(cfg, "gold")
    goals = io.read_table(gold / TABLE_FILES["goals"], Goal, validate=False)
    chain = io.read_table(gold / TABLE_FILES["goal_chain"], GoalChainEvent, validate=False)
    labels = derive_labels(cfg, goals, chain)
    logger.info(
        "labels for %d goals: %s",
        labels.height,
        ", ".join(f"{name} {int(labels[name].sum())}" for name in DERIVED_LABELS),
    )
    return labels

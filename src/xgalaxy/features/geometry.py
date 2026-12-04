"""Per-goal geometry features: how the ball travelled, independent of labels.

Turns the gold `goals`, `goal_chain` and `goal_freeze` tables into two numeric
blocks per goal: the ball path resampled by arc length (x, y pairs) and a set of
handcrafted scalars (counts, shape, key moments, shot, pressure). The geometry
embedding view (`xgalaxy.embed.geometry`) standardizes, weights and compresses
them.

The builders read only the columns listed in `GOAL_COLUMNS`, `CHAIN_COLUMNS`
and `FREEZE_COLUMNS`. Technique, body part, play pattern and shot type are the
evaluation labels, so they (and anything derived from them, such as
`is_penalty`, `set_piece_origin` or the chain `pass_type`) never enter here.

Coordinates are StatsBomb pitch units (120 x 80) with the scoring team attacking
toward x = pitch_length; standardization makes the unit choice irrelevant.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
import polars as pl

logger = logging.getLogger(__name__)

# Labels used by the evaluation; they must never reach the geometry view.
LABEL_COLUMNS: frozenset[str] = frozenset({"technique", "body_part", "play_pattern", "shot_type"})

# The only columns the builder reads. Kept explicit so a test can prove that
# no label column (or a column derived from one) feeds the view.
GOAL_COLUMNS: tuple[str, ...] = ("goal_id", "start_x", "start_y", "end_y", "end_z", "xg")
CHAIN_COLUMNS: tuple[str, ...] = (
    "goal_id",
    "seq",
    "event_type",
    "x0",
    "y0",
    "x1",
    "y1",
    "t_offset_s",
    "pass_cross",
    "pass_through_ball",
)
FREEZE_COLUMNS: tuple[str, ...] = ("goal_id", "source", "teammate", "keeper", "actor", "x", "y")

# StatsBomb draws the goal 8 units wide (posts at y = 36 and y = 44 on an 80-wide
# pitch): a property of the coordinate system, not a tunable.
GOAL_HALF_WIDTH = 4.0

SCALAR_NAMES: tuple[str, ...] = (
    "n_passes",
    "n_carries",
    "n_dribbles",
    "n_crosses",
    "duration_s",
    "start_x",
    "path_length",
    "verticality",
    "width_used",
    "longest_carry",
    "through_ball",
    "cutback",
    "shot_distance",
    "shot_angle",
    "end_y",
    "end_z",
    "end_z_missing",
    "xg",
    "defenders_in_cone",
    "keeper_distance",
    "keeper_missing",
    "freeze_missing",
)

# Heavy-tailed scalars are compressed with log1p before standardization so a few
# 25-pass moves or 60-second possessions do not dominate the scalar block.
LOG_SCALARS: frozenset[str] = frozenset(
    {
        "n_passes",
        "n_carries",
        "n_dribbles",
        "n_crosses",
        "duration_s",
        "path_length",
        "longest_carry",
        "defenders_in_cone",
    }
)


@dataclass(frozen=True)
class ChainStep:
    """One build-up event, as the geometry view sees it."""

    event_type: str
    x0: float
    y0: float
    x1: float
    y1: float
    t_offset_s: float
    cross: bool = False
    through_ball: bool = False


@dataclass(frozen=True)
class Shot:
    """The scoring shot: where it was taken and where it went."""

    x: float
    y: float
    end_y: float
    end_z: float | None
    xg: float


@dataclass(frozen=True)
class FramePlayer:
    """One player in the shot's freeze-frame (teammate is relative to the shooter)."""

    teammate: bool
    keeper: bool
    x: float
    y: float
    actor: bool = False


@dataclass(frozen=True)
class PitchSpec:
    """Pitch size and the geometry thresholds the scalars need."""

    length: float
    width: float
    cutback_min_x: float


@dataclass(frozen=True)
class GeometryFeatures:
    """Feature blocks for a list of goals, row-aligned with `goal_ids`."""

    goal_ids: tuple[str, ...]
    path: np.ndarray  # (n, 2 * path_points): x0, y0, x1, y1, ...
    scalars: np.ndarray  # (n, len(SCALAR_NAMES))


# ---------------------------------------------------------------- ball path


def path_points(steps: Sequence[ChainStep]) -> np.ndarray:
    """Polyline of the ball: each event's start then end point, in chain order."""
    if not steps:
        raise ValueError("a goal chain needs at least the shot")
    return np.array([p for s in steps for p in ((s.x0, s.y0), (s.x1, s.y1))], dtype=np.float64)


def polyline_length(points: np.ndarray) -> float:
    """Total length of a polyline given as an (k, 2) array."""
    return float(np.linalg.norm(np.diff(points, axis=0), axis=1).sum())


def resample_path(points: np.ndarray, n: int) -> np.ndarray:
    """`n` points spaced evenly by arc length along the polyline.

    A zero-length path (every point identical) repeats its single point, so the
    result is always finite.
    """
    if n < 2:
        raise ValueError("resampling needs at least 2 points")
    seg = np.linalg.norm(np.diff(points, axis=0), axis=1)
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    total = cum[-1]
    if total == 0.0:
        return np.repeat(points[:1], n, axis=0)
    # Drop repeated arc positions (zero-length segments) so interp is well defined.
    keep = np.concatenate([[True], np.diff(cum) > 0])
    targets = np.linspace(0.0, total, n)
    xs = np.interp(targets, cum[keep], points[keep, 0])
    ys = np.interp(targets, cum[keep], points[keep, 1])
    return np.column_stack([xs, ys])


# ---------------------------------------------------------------- scalars


def shot_angle(x: float, y: float, pitch: PitchSpec) -> float:
    """Angle (radians) the goal mouth subtends from the shot location."""
    centre = pitch.width / 2
    left = math.atan2(centre - GOAL_HALF_WIDTH - y, pitch.length - x)
    right = math.atan2(centre + GOAL_HALF_WIDTH - y, pitch.length - x)
    return abs(right - left)


def _sign(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    return (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1])


def in_shot_cone(px: float, py: float, shot: Shot, pitch: PitchSpec) -> bool:
    """Is (px, py) inside the triangle formed by the shot location and both posts?"""
    centre = pitch.width / 2
    a = (shot.x, shot.y)
    b = (pitch.length, centre - GOAL_HALF_WIDTH)
    c = (pitch.length, centre + GOAL_HALF_WIDTH)
    p = (px, py)
    d1, d2, d3 = _sign(p, a, b), _sign(p, b, c), _sign(p, c, a)
    has_neg = d1 < 0 or d2 < 0 or d3 < 0
    has_pos = d1 > 0 or d2 > 0 or d3 > 0
    return not (has_neg and has_pos)


def pressure_features(
    shot: Shot, frame: Sequence[FramePlayer], pitch: PitchSpec
) -> dict[str, float]:
    """Defenders in the shot cone and the keeper's distance from the goal line.

    Goals without a freeze-frame (or without a visible keeper) get 0 plus a
    missing indicator: the indicator carries the information, so the imputed
    constant only has to be deterministic.
    """
    if not frame:
        return {
            "defenders_in_cone": 0.0,
            "keeper_distance": 0.0,
            "keeper_missing": 1.0,
            "freeze_missing": 1.0,
        }
    opponents = [p for p in frame if not p.teammate and not p.actor]
    defenders = sum(1 for p in opponents if not p.keeper and in_shot_cone(p.x, p.y, shot, pitch))
    keepers = [p for p in opponents if p.keeper]
    keeper_distance = min(pitch.length - p.x for p in keepers) if keepers else 0.0
    return {
        "defenders_in_cone": float(defenders),
        "keeper_distance": float(max(keeper_distance, 0.0)),
        "keeper_missing": 0.0 if keepers else 1.0,
        "freeze_missing": 0.0,
    }


def scalar_features(
    steps: Sequence[ChainStep], shot: Shot, frame: Sequence[FramePlayer], pitch: PitchSpec
) -> dict[str, float]:
    """Handcrafted scalars for one goal, keyed by `SCALAR_NAMES`; never NaN."""
    points = path_points(steps)
    length = polyline_length(points)
    passes = [s for s in steps if s.event_type == "Pass"]
    carries = [s for s in steps if s.event_type == "Carry"]
    carry_lengths = [math.hypot(s.x1 - s.x0, s.y1 - s.y0) for s in carries]
    # A cutback: a pass from deep in the box (x > cutback_min_x) played backwards.
    cutback = any(s.x0 > pitch.cutback_min_x and s.x1 < s.x0 for s in passes)
    goal_y = pitch.width / 2
    values: dict[str, float] = {
        "n_passes": float(len(passes)),
        "n_carries": float(len(carries)),
        "n_dribbles": float(sum(s.event_type == "Dribble" for s in steps)),
        "n_crosses": float(sum(s.cross for s in passes)),
        "duration_s": float(-min(s.t_offset_s for s in steps)),
        "start_x": float(points[0, 0]),
        "path_length": length,
        # Zero-length path: no movement, so no direction either.
        "verticality": float((points[-1, 0] - points[0, 0]) / length) if length > 0 else 0.0,
        "width_used": float(points[:, 1].max() - points[:, 1].min()),
        "longest_carry": max(carry_lengths, default=0.0),
        "through_ball": float(any(s.through_ball for s in passes)),
        "cutback": float(cutback),
        "shot_distance": math.hypot(pitch.length - shot.x, goal_y - shot.y),
        "shot_angle": shot_angle(shot.x, shot.y, pitch),
        "end_y": shot.end_y,
        # end_z is optional upstream: impute 0 and flag it, so it is deterministic.
        "end_z": shot.end_z if shot.end_z is not None else 0.0,
        "end_z_missing": 0.0 if shot.end_z is not None else 1.0,
        "xg": shot.xg,
        **pressure_features(shot, frame, pitch),
    }
    return {name: float(values[name]) for name in SCALAR_NAMES}


def scalar_vector(values: dict[str, float]) -> np.ndarray:
    """Scalars in `SCALAR_NAMES` order, heavy-tailed ones log1p-compressed."""
    return np.array(
        [math.log1p(values[n]) if n in LOG_SCALARS else values[n] for n in SCALAR_NAMES],
        dtype=np.float64,
    )


# ---------------------------------------------------------------- tables


def frame_from_rows(rows: Sequence[dict[str, object]]) -> list[FramePlayer]:
    """One goal's freeze-frame; the event freeze-frame wins over the 360 frame.

    The event freeze-frame names every player and always holds the keeper; the
    360 frame only covers the broadcast view, so it is the fallback.
    """
    shot_rows = [r for r in rows if r["source"] == "shot"]
    chosen = shot_rows or list(rows)
    return [
        FramePlayer(
            teammate=bool(r["teammate"]),
            keeper=bool(r["keeper"]),
            actor=bool(r["actor"]),
            x=float(r["x"]),  # type: ignore[arg-type]
            y=float(r["y"]),  # type: ignore[arg-type]
        )
        for r in chosen
    ]


def build_features(
    goals: pl.DataFrame,
    chain: pl.DataFrame,
    freeze: pl.DataFrame,
    pitch: PitchSpec,
    path_points_n: int,
) -> GeometryFeatures:
    """Feature blocks for every goal in `goals`, in the order of `goals`."""
    goals = goals.select(GOAL_COLUMNS)
    chain = chain.select(CHAIN_COLUMNS).sort("goal_id", "seq")
    freeze = freeze.select(FREEZE_COLUMNS)
    steps_by_goal: dict[str, list[ChainStep]] = {}
    for r in chain.iter_rows(named=True):
        steps_by_goal.setdefault(r["goal_id"], []).append(
            ChainStep(
                event_type=r["event_type"],
                x0=r["x0"],
                y0=r["y0"],
                x1=r["x1"],
                y1=r["y1"],
                t_offset_s=r["t_offset_s"],
                cross=r["pass_cross"],
                through_ball=r["pass_through_ball"],
            )
        )
    frame_rows: dict[str, list[dict[str, object]]] = {}
    for r in freeze.iter_rows(named=True):
        frame_rows.setdefault(r["goal_id"], []).append(r)

    ids: list[str] = []
    paths: list[np.ndarray] = []
    scalars: list[np.ndarray] = []
    for g in goals.iter_rows(named=True):
        shot = Shot(x=g["start_x"], y=g["start_y"], end_y=g["end_y"], end_z=g["end_z"], xg=g["xg"])
        steps = steps_by_goal.get(g["goal_id"])
        if not steps:
            # Gold always stores the shot as the last chain step; this keeps the
            # builder total if a chain is ever missing.
            logger.warning("goal %s has no chain; using the shot alone", g["goal_id"])
            steps = [ChainStep("Shot", shot.x, shot.y, pitch.length, shot.end_y, 0.0)]
        frame = frame_from_rows(frame_rows.get(g["goal_id"], []))
        ids.append(g["goal_id"])
        paths.append(resample_path(path_points(steps), path_points_n).reshape(-1))
        scalars.append(scalar_vector(scalar_features(steps, shot, frame, pitch)))
    width = 2 * path_points_n
    return GeometryFeatures(
        goal_ids=tuple(ids),
        path=np.vstack(paths) if paths else np.zeros((0, width)),
        scalars=np.vstack(scalars) if scalars else np.zeros((0, len(SCALAR_NAMES))),
    )

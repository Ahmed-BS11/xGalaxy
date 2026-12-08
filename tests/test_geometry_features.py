"""Geometry features on hand-made chains: path resampling, scalars, degenerate cases."""

from __future__ import annotations

import math

import numpy as np
import polars as pl
import pytest

from xgalaxy.features.geometry import (
    LOG_SCALARS,
    SCALAR_NAMES,
    ChainStep,
    FramePlayer,
    PitchSpec,
    Shot,
    build_features,
    frame_from_rows,
    in_shot_cone,
    path_points,
    polyline_length,
    resample_path,
    scalar_features,
    scalar_vector,
    shot_angle,
)

PITCH = PitchSpec(length=120.0, width=80.0, cutback_min_x=114.0)


def _shot(x: float = 108.0, y: float = 40.0, end_z: float | None = 1.0) -> Shot:
    return Shot(x=x, y=y, end_y=40.0, end_z=end_z, xg=0.3)


def _move() -> list[ChainStep]:
    """Carry 20 forward, cross from the right byline, cutback, then the shot."""
    return [
        ChainStep("Carry", 60, 70, 80, 70, -12.0),
        ChainStep("Dribble", 80, 70, 80, 70, -10.0),
        ChainStep("Pass", 80, 70, 116, 75, -8.0, through_ball=True),
        ChainStep("Pass", 116, 75, 110, 45, -4.0, cross=True),
        ChainStep("Shot", 110, 45, 120, 40, 0.0),
    ]


def test_resample_is_even_by_arc_length() -> None:
    points = np.array([[0.0, 0.0], [10.0, 0.0], [10.0, 10.0]])
    out = resample_path(points, 5)
    assert out.shape == (5, 2)
    np.testing.assert_allclose(out[0], [0, 0])
    np.testing.assert_allclose(out[2], [10, 0])
    np.testing.assert_allclose(out[-1], [10, 10])
    np.testing.assert_allclose(np.linalg.norm(np.diff(out, axis=0), axis=1), 5.0)


def test_resample_zero_length_path_repeats_the_point() -> None:
    out = resample_path(np.array([[50.0, 20.0], [50.0, 20.0]]), 4)
    np.testing.assert_array_equal(out, [[50.0, 20.0]] * 4)


def test_resample_skips_zero_length_segments() -> None:
    points = np.array([[0.0, 0.0], [4.0, 0.0], [4.0, 0.0], [8.0, 0.0]])
    out = resample_path(points, 3)
    np.testing.assert_allclose(out, [[0, 0], [4, 0], [8, 0]])


def test_resample_needs_two_points() -> None:
    with pytest.raises(ValueError, match="at least 2"):
        resample_path(np.zeros((2, 2)), 1)


def test_path_points_needs_a_step() -> None:
    with pytest.raises(ValueError, match="at least the shot"):
        path_points([])


def test_scalars_on_a_hand_made_move() -> None:
    values = scalar_features(_move(), _shot(110, 45), [], PITCH)
    assert list(values) == list(SCALAR_NAMES)
    assert (values["n_passes"], values["n_carries"], values["n_dribbles"]) == (2, 1, 1)
    assert values["n_crosses"] == 1
    assert values["duration_s"] == 12
    assert values["start_x"] == 60
    assert values["longest_carry"] == 20
    assert values["through_ball"] == 1
    assert values["cutback"] == 1  # 116 -> 110, from beyond x = 114
    assert values["width_used"] == 75 - 40
    length = polyline_length(path_points(_move()))
    assert values["path_length"] == pytest.approx(length)
    assert values["verticality"] == pytest.approx((120 - 60) / length)
    assert values["shot_distance"] == pytest.approx(math.hypot(10, 5))
    assert values["freeze_missing"] == 1 and values["keeper_missing"] == 1


def test_cutback_needs_depth_and_a_backward_pass() -> None:
    shallow = [ChainStep("Pass", 100, 70, 90, 40, -2.0), ChainStep("Shot", 90, 40, 120, 40, 0.0)]
    forward = [ChainStep("Pass", 115, 70, 118, 40, -2.0), ChainStep("Shot", 118, 40, 120, 40, 0)]
    assert scalar_features(shallow, _shot(90), [], PITCH)["cutback"] == 0
    assert scalar_features(forward, _shot(118), [], PITCH)["cutback"] == 0


def test_penalty_like_single_shot_is_finite() -> None:
    steps = [ChainStep("Shot", 108, 40, 120, 40, 0.0)]
    values = scalar_features(steps, _shot(), [], PITCH)
    assert all(math.isfinite(v) for v in values.values())
    assert values["duration_s"] == 0 and values["n_passes"] == 0
    assert values["verticality"] == pytest.approx(1.0)
    assert values["longest_carry"] == 0


def test_zero_length_path_has_zero_verticality() -> None:
    steps = [ChainStep("Shot", 120, 40, 120, 40, 0.0)]
    values = scalar_features(steps, _shot(120, 40), [], PITCH)
    assert values["path_length"] == 0 and values["verticality"] == 0
    assert all(math.isfinite(v) for v in scalar_vector(values))


def test_missing_end_z_is_imputed_and_flagged() -> None:
    steps = [ChainStep("Shot", 108, 40, 120, 40, 0.0)]
    known = scalar_features(steps, _shot(end_z=1.5), [], PITCH)
    missing = scalar_features(steps, _shot(end_z=None), [], PITCH)
    assert (known["end_z"], known["end_z_missing"]) == (1.5, 0)
    assert (missing["end_z"], missing["end_z_missing"]) == (0, 1)


def test_shot_angle_is_widest_in_front_of_goal() -> None:
    central = shot_angle(108, 40, PITCH)
    wide = shot_angle(108, 10, PITCH)
    assert central == pytest.approx(2 * math.atan2(4, 12))
    assert 0 < wide < central


def test_shot_cone_membership() -> None:
    shot = _shot(100, 40)
    assert in_shot_cone(110, 40, shot, PITCH)
    assert not in_shot_cone(110, 50, shot, PITCH)
    assert not in_shot_cone(90, 40, shot, PITCH)


def test_pressure_from_the_freeze_frame() -> None:
    frame = [
        FramePlayer(teammate=False, keeper=True, x=117, y=40),
        FramePlayer(teammate=False, keeper=False, x=112, y=40),  # in the cone
        FramePlayer(teammate=False, keeper=False, x=112, y=60),  # outside
        FramePlayer(teammate=True, keeper=False, x=114, y=40),  # a teammate
        FramePlayer(teammate=False, keeper=False, x=108, y=40, actor=True),  # 360 shooter
    ]
    steps = [ChainStep("Shot", 108, 40, 120, 40, 0.0)]
    values = scalar_features(steps, _shot(), frame, PITCH)
    assert values["defenders_in_cone"] == 1
    assert values["keeper_distance"] == 3
    assert values["keeper_missing"] == 0 and values["freeze_missing"] == 0


def test_frame_without_keeper_is_flagged() -> None:
    frame = [FramePlayer(teammate=False, keeper=False, x=112, y=40)]
    steps = [ChainStep("Shot", 108, 40, 120, 40, 0.0)]
    values = scalar_features(steps, _shot(), frame, PITCH)
    assert values["keeper_missing"] == 1 and values["freeze_missing"] == 0


def test_event_freeze_frame_wins_over_360() -> None:
    rows: list[dict[str, object]] = [
        {"source": "360", "teammate": False, "keeper": True, "actor": False, "x": 100.0, "y": 1.0},
        {"source": "shot", "teammate": False, "keeper": True, "actor": False, "x": 119.0, "y": 2},
    ]
    assert [p.x for p in frame_from_rows(rows)] == [119.0]
    assert [p.x for p in frame_from_rows(rows[:1])] == [100.0]


def test_scalar_vector_log_compresses_heavy_tails() -> None:
    values = scalar_features(_move(), _shot(110, 45), [], PITCH)
    vec = scalar_vector(values)
    for i, name in enumerate(SCALAR_NAMES):
        expected = math.log1p(values[name]) if name in LOG_SCALARS else values[name]
        assert vec[i] == pytest.approx(expected)


def _tables() -> tuple[pl.DataFrame, pl.DataFrame, pl.DataFrame]:
    goals = pl.DataFrame(
        {
            "goal_id": ["a", "b"],
            "start_x": [110.0, 108.0],
            "start_y": [45.0, 40.0],
            "end_y": [40.0, 41.0],
            "end_z": [1.0, None],
            "xg": [0.3, 0.78],
        }
    )
    move = _move()
    chain = pl.DataFrame(
        {
            "goal_id": ["a"] * len(move),
            "seq": list(range(len(move)))[::-1],  # unsorted on purpose
            "event_type": [s.event_type for s in move][::-1],
            "x0": [float(s.x0) for s in move][::-1],
            "y0": [float(s.y0) for s in move][::-1],
            "x1": [float(s.x1) for s in move][::-1],
            "y1": [float(s.y1) for s in move][::-1],
            "t_offset_s": [s.t_offset_s for s in move][::-1],
            "pass_cross": [s.cross for s in move][::-1],
            "pass_through_ball": [s.through_ball for s in move][::-1],
        }
    )
    freeze = pl.DataFrame(
        {
            "goal_id": ["a"],
            "source": ["shot"],
            "teammate": [False],
            "keeper": [True],
            "actor": [False],
            "x": [118.0],
            "y": [40.0],
        }
    )
    return goals, chain, freeze


def test_build_features_orders_rows_and_falls_back_without_a_chain() -> None:
    goals, chain, freeze = _tables()
    feats = build_features(goals, chain, freeze, PITCH, path_points_n=8)
    assert feats.goal_ids == ("a", "b")
    assert feats.path.shape == (2, 16) and feats.scalars.shape == (2, len(SCALAR_NAMES))
    assert np.isfinite(feats.path).all() and np.isfinite(feats.scalars).all()
    np.testing.assert_allclose(feats.path[0, :2], [60, 70])  # chain sorted by seq
    np.testing.assert_allclose(feats.path[1, :2], [108, 40])  # shot-only fallback
    keeper = SCALAR_NAMES.index("keeper_distance")
    assert feats.scalars[0, keeper] == pytest.approx(2.0)


def test_build_features_on_no_goals() -> None:
    goals, chain, freeze = _tables()
    feats = build_features(goals.head(0), chain, freeze, PITCH, path_points_n=8)
    assert feats.path.shape == (0, 16) and feats.scalars.shape == (0, len(SCALAR_NAMES))

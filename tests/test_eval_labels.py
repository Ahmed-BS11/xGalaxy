"""Eval labels derived from gold goals and chains (hand-made tables)."""

from __future__ import annotations

import polars as pl
import pytest

from xgalaxy.config import load_config
from xgalaxy.eval.labels import LABELS, derive_labels


def _goal(goal_id, player, start_x, start_y, body_part="Right Foot"):
    return {
        "goal_id": goal_id,
        "player": player,
        "technique": "Normal",
        "body_part": body_part,
        "play_pattern": "Regular Play",
        "shot_type": "Open Play",
        "start_x": start_x,
        "start_y": start_y,
    }


def _event(goal_id, event_type, player, x0, y0, x1, y1, cut_back=False):
    return {
        "goal_id": goal_id,
        "event_type": event_type,
        "player": player,
        "x0": x0,
        "y0": y0,
        "x1": x1,
        "y1": y1,
        "pass_cut_back": cut_back,
    }


def test_derive_labels_thresholds_in_metres():
    cfg = load_config()
    goals = pl.DataFrame(
        [
            # 30 units = 27.4 m out: long range.
            _goal("a", "A", 90.0, 40.0),
            # 27 units = 24.7 m: just inside 25 m.
            _goal("b", "B", 93.0, 40.0, body_part="Head"),
            _goal("c", "C", 110.0, 40.0),
            _goal("d", "D", 110.0, 40.0),
        ]
    )
    chain = pl.DataFrame(
        [
            # a: one pass, then the scorer carries 40 units (36.6 m): solo run.
            _event("a", "Pass", "X", 40, 40, 50, 40),
            _event("a", "Carry", "A", 50, 40, 90, 40),
            _event("a", "Dribble", "A", 70, 40, 70, 40),
            _event("a", "Shot", "A", 90, 40, 120, 40),
            # b: the carry is a team-mate's, so it is no solo run.
            _event("b", "Carry", "Y", 40, 40, 90, 40),
            _event("b", "Shot", "B", 93, 40, 120, 40),
            # c: eight passes, the last a cut-back.
            *[_event("c", "Pass", "Z", 60 + i, 40, 61 + i, 40) for i in range(7)],
            _event("c", "Pass", "Z", 115, 70, 110, 40, cut_back=True),
            _event("c", "Shot", "C", 110, 40, 120, 40),
        ]
    )
    labels = derive_labels(cfg, goals, chain)
    assert labels["goal_id"].to_list() == ["a", "b", "c", "d"]
    assert labels.columns == ["goal_id", *LABELS, "shot_distance_m"]
    assert labels["shot_distance_m"][0] == pytest.approx(30 * 0.9144)
    assert labels["long_range"].to_list() == [True, False, False, False]
    assert labels["solo_run"].to_list() == [True, False, False, False]
    assert labels["team_move"].to_list() == [False, False, True, False]
    assert labels["cutback"].to_list() == [False, False, True, False]
    assert labels["header"].to_list() == [False, True, False, False]

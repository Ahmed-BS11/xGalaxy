import datetime as dt

import polars as pl
import pytest

from xgalaxy.config import load_config
from xgalaxy.transform.io import to_frame, write_table
from xgalaxy.transform.schemas import Goal
from xgalaxy.transform.summary import (
    DataSummary,
    decision_line,
    render_markdown,
    summarize,
    write_summary,
)


def _goal(**overrides) -> Goal:
    values = dict(
        goal_id="g1",
        match_id=1,
        competition_id=55,
        competition="UEFA Euro",
        season_id=43,
        season="2020",
        competition_gender="male",
        competition_stage="Final",
        date=dt.date(2021, 7, 11),
        team="England",
        opponent="Italy",
        player="Luke Shaw",
        minute=1,
        second=57,
        period=1,
        score_before_team=0,
        score_before_opponent=0,
        game_state="opener",
        is_winning_goal=False,
        xg=0.08,
        technique="Half Volley",
        body_part="Left Foot",
        shot_type="Open Play",
        play_pattern="From Corner",
        set_piece_origin=None,
        start_x=108.0,
        start_y=50.0,
        end_x=120.0,
        end_y=37.0,
        end_z=0.5,
        is_penalty=False,
        has_360=True,
        chain_len=3,
    )
    values.update(overrides)
    return Goal(**values)


WSL = dict(competition_id=37, competition="FA Women's Super League", competition_gender="female")


def _goals() -> pl.DataFrame:
    rows = [
        # Euro: 2 seasons, 2 matches, 2 goals, both with 360, one penalty.
        _goal(goal_id="e1", match_id=1, season_id=43, is_penalty=True),
        _goal(goal_id="e2", match_id=2, season_id=244, season="2024"),
        # WSL: 1 season, 2 matches, 3 goals, none with 360, one penalty.
        _goal(goal_id="w1", match_id=10, season_id=90, has_360=False, **WSL),
        _goal(goal_id="w2", match_id=10, season_id=90, has_360=False, **WSL),
        _goal(goal_id="w3", match_id=11, season_id=90, has_360=False, is_penalty=True, **WSL),
        # World Cup: 1 goal.
        _goal(goal_id="c1", match_id=20, competition_id=43, competition="FIFA World Cup"),
    ]
    return to_frame(rows, Goal)


@pytest.fixture
def cfg():
    return load_config()


def test_counts_and_percentages(cfg):
    s = summarize(_goals(), cfg)
    assert s.total_goals == 6
    assert s.n_matches == 5
    assert s.n_competitions == 3
    assert s.pct_with_360 == pytest.approx(50.0)
    assert s.pct_penalties == pytest.approx(100 / 3)
    assert s.source_commit == cfg.source.commit
    assert s.threshold == cfg.extraction.non_goal_shots_threshold


def test_per_competition_rows_sorted_by_goals(cfg):
    comps = summarize(_goals(), cfg).competitions
    assert [c.competition for c in comps] == [
        "FA Women's Super League",
        "UEFA Euro",
        "FIFA World Cup",
    ]
    wsl, euro, wc = comps
    assert (wsl.competition_gender, wsl.seasons, wsl.matches, wsl.goals) == ("female", 1, 2, 3)
    assert wsl.pct_360 == 0.0
    assert wsl.pct_penalty == pytest.approx(100 / 3)
    assert (euro.seasons, euro.matches, euro.goals) == (2, 2, 2)
    assert euro.pct_360 == 100.0
    assert euro.pct_penalty == 50.0
    assert (wc.goals, wc.pct_penalty) == (1, 0.0)


def test_sort_ties_break_on_name(cfg):
    df = to_frame(
        [
            _goal(goal_id="z", competition_id=1, competition="Zeta"),
            _goal(goal_id="a", competition_id=2, competition="Alpha"),
        ],
        Goal,
    )
    assert [c.competition for c in summarize(df, cfg).competitions] == ["Alpha", "Zeta"]


def test_threshold_below_means_non_goal_shots_in_v1():
    cfg = load_config(overrides={"extraction.non_goal_shots_threshold": "7"})
    s = summarize(_goals(), cfg)
    assert s.non_goal_shots_in_v1
    assert "**Non-goal shots: in v1.**" in render_markdown(s)
    assert decision_line(s, "2026-12-04") == (
        "- 2026-12-04 · Non-goal shots · stretch → in v1 · 6 goals vs threshold 7"
    )


@pytest.mark.parametrize("threshold", ["6", "5"])
def test_threshold_at_or_above_stays_stretch(threshold):
    cfg = load_config(overrides={"extraction.non_goal_shots_threshold": threshold})
    s = summarize(_goals(), cfg)
    assert not s.non_goal_shots_in_v1
    assert "**Non-goal shots: stays stretch.**" in render_markdown(s)
    assert decision_line(s, "2026-12-04").endswith(
        f"stretch → stays stretch · 6 goals vs threshold {threshold}"
    )


def test_markdown_has_required_stats(cfg):
    md = render_markdown(summarize(_goals(), cfg))
    assert "**Total goals:** 6" in md
    assert "**Goals with 360 data:** 50.0%" in md
    assert "**Penalties:** 33.3%" in md
    assert "**Matches:** 5" in md
    assert "**Competitions:** 3" in md
    assert "## Goals per competition" in md
    assert "| FA Women's Super League | female | 1 | 2 | 3 | 0.0% | 33.3% |" in md
    assert "## Scope decision" in md
    assert str(cfg.source.commit) in md


def test_rendering_is_deterministic(cfg):
    df = _goals()
    first = render_markdown(summarize(df, cfg))
    # Shuffled input must not change the output either.
    second = render_markdown(summarize(df.sample(fraction=1.0, shuffle=True, seed=1), cfg))
    assert first == second


def test_empty_table(cfg):
    s = summarize(to_frame([], Goal), cfg)
    assert (s.total_goals, s.n_matches, s.n_competitions) == (0, 0, 0)
    assert s.pct_with_360 == 0.0 and s.non_goal_shots_in_v1
    assert "**Total goals:** 0" in render_markdown(s)


def test_write_summary(tmp_path):
    cfg = load_config(
        overrides={
            "paths.data_dir": str(tmp_path / "data"),
            "paths.reports_dir": str(tmp_path / "reports"),
        }
    )
    goals_path = tmp_path / "data" / "gold" / "goals.parquet"
    write_table(_goals(), goals_path, Goal)
    s = write_summary(cfg)
    assert isinstance(s, DataSummary)
    out = tmp_path / "reports" / "data_summary.md"
    assert out.read_text(encoding="utf-8") == render_markdown(s)
    # Rerun gives a byte-identical file.
    write_summary(cfg, goals_path)
    assert out.read_text(encoding="utf-8") == render_markdown(s)

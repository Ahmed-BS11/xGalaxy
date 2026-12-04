import datetime as dt
from pathlib import Path

import polars as pl
import pytest
from pydantic import ValidationError

from xgalaxy.transform import raw
from xgalaxy.transform.io import polars_schema, read_table, to_frame, validate_frame, write_table
from xgalaxy.transform.schemas import (
    GOLD_TABLES,
    CardChainStep,
    Goal,
    GoalCard,
    GoalCardContent,
    GoalChainEvent,
    SilverEvent,
)

FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"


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


def test_every_gold_table_has_a_polars_schema():
    for model in [*GOLD_TABLES.values(), SilverEvent]:
        assert len(polars_schema(model)) == len(model.model_fields)


def test_goal_roundtrip(tmp_path):
    path = tmp_path / "goals.parquet"
    write_table([_goal(), _goal(goal_id="g2", end_z=None)], path, Goal)
    df = read_table(path, Goal)
    assert df.height == 2
    assert df["date"].dtype == pl.Date
    assert df.filter(pl.col("goal_id") == "g2")["end_z"].item() is None


def test_empty_table_keeps_schema(tmp_path):
    path = tmp_path / "chain.parquet"
    df = write_table([], path, GoalChainEvent)
    assert df.height == 0
    assert read_table(path, GoalChainEvent).schema == polars_schema(GoalChainEvent)


def test_invalid_row_is_rejected():
    with pytest.raises(ValidationError):
        _goal(competition_gender="mixed")
    df = to_frame([_goal()], Goal).with_columns(pl.lit("bad").alias("game_state"))
    with pytest.raises(ValidationError):
        validate_frame(df, Goal)


def test_card_json_roundtrip():
    step = CardChainStep(
        type="Shot",
        player="Luke Shaw",
        pass_type=None,
        pass_height=None,
        cross=False,
        through_ball=False,
        cut_back=False,
        start=(108.0, 50.0),
        end=(120.0, 37.0),
    )
    goal = _goal()
    content = GoalCardContent(
        goal_id=goal.goal_id,
        competition=goal.competition,
        season=goal.season,
        competition_stage=goal.competition_stage,
        date=goal.date,
        team=goal.team,
        opponent=goal.opponent,
        player=goal.player,
        minute=goal.minute,
        score_before=(0, 0),
        score_after=(1, 0),
        final_score=(1, 1),
        game_state="opener",
        is_winning_goal=False,
        xg=goal.xg,
        technique=goal.technique,
        body_part=goal.body_part,
        shot_type=goal.shot_type,
        play_pattern=goal.play_pattern,
        set_piece_origin=None,
        is_penalty=False,
        chain=[step],
        chain_duration_s=0.0,
        n_passes=0,
    )
    card = GoalCard(goal_id="g1", card_json=content.model_dump_json())
    assert card.content() == content


def test_raw_reader_on_fixture():
    matches = list(raw.iter_matches(FIXTURE))
    assert {m["match_id"] for m in matches} == {3795506, 3930166, 3857267}
    events = raw.load_events(FIXTURE, 3857267)
    assert [e["index"] for e in events] == sorted(e["index"] for e in events)
    assert raw.load_three_sixty(FIXTURE, 3930166) is None
    assert raw.load_three_sixty(FIXTURE, 3857267)
    assert raw.timestamp_seconds("00:09:21.989") == pytest.approx(561.989)


def test_malformed_three_sixty_is_treated_as_missing(tmp_path):
    (tmp_path / "three-sixty").mkdir()
    (tmp_path / "three-sixty" / "1.json").write_text('[{"event_uuid": "a"')
    assert raw.load_three_sixty(tmp_path, 1) is None


def test_iter_matches_applies_curation_filter():
    assert len(list(raw.iter_matches(FIXTURE, ["male"]))) == 3
    assert list(raw.iter_matches(FIXTURE, [])) == []

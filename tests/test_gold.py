"""Gold tables built from the 3-match StatsBomb fixture (offline)."""

from __future__ import annotations

from pathlib import Path

import polars as pl
import pytest

from xgalaxy.config import Config, load_config
from xgalaxy.transform import io, raw
from xgalaxy.transform.chain import select_chain, set_piece_origin
from xgalaxy.transform.gold import TABLE_FILES, build_gold, game_state
from xgalaxy.transform.schemas import GOLD_TABLES, GoalCard

FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"
FINAL, PORTUGAL_CZECH, NORWAY_NI = 3795506, 3930166, 3835320


def _build(tmp_path: Path, **overrides: object) -> tuple[Config, dict[str, int]]:
    cfg = load_config(
        overrides={"paths.data_dir": str(tmp_path), **{k: str(v) for k, v in overrides.items()}}
    )
    return cfg, build_gold(cfg, FIXTURE)


@pytest.fixture(scope="module")
def built(tmp_path_factory: pytest.TempPathFactory) -> tuple[Config, dict[str, int]]:
    return _build(tmp_path_factory.mktemp("gold"))


@pytest.fixture(scope="module")
def tables(built: tuple[Config, dict[str, int]]) -> dict[str, pl.DataFrame]:
    cfg, _ = built
    gold = io.layer_dir(cfg, "gold")
    return {
        name: io.read_table(gold / TABLE_FILES[name], model, validate=True)
        for name, model in GOLD_TABLES.items()
    }


# ---------------------------------------------------------------- goals


def test_goal_counts(built: tuple[Config, dict[str, int]], tables: dict[str, pl.DataFrame]) -> None:
    _, counts = built
    goals = tables["goals"]
    assert counts["goals"] == goals.height == 9
    assert counts["goal_cards"] == 9
    per_match = dict(goals.group_by("match_id").len().iter_rows())
    assert per_match == {FINAL: 2, PORTUGAL_CZECH: 2, NORWAY_NI: 5}
    assert set(goals["goal_id"]) == set(tables["goal_cards"]["goal_id"])
    assert goals["goal_id"].is_unique().all()


def test_shootout_excluded(tables: dict[str, pl.DataFrame]) -> None:
    shootout = [
        e
        for e in raw.load_events(FIXTURE, FINAL)
        if e["type"]["name"] == "Shot" and e["period"] == 5
    ]
    assert len(shootout) == 10
    assert not set(tables["goals"]["goal_id"]) & {e["id"] for e in shootout}
    assert 5 not in tables["goals"]["period"].to_list()
    final = tables["goals"].filter(pl.col("match_id") == FINAL).sort("minute")
    assert final["player"].to_list() == ["Luke Shaw", "Leonardo Bonucci"]
    assert final["game_state"].to_list() == ["opener", "equaliser"]
    # 1-1 after extra time: a shootout win does not make a "winner".
    assert not final["is_winning_goal"].any()


def test_own_goal_excluded_but_counted_in_score(tables: dict[str, pl.DataFrame]) -> None:
    events = raw.load_events(FIXTURE, PORTUGAL_CZECH)
    own_goal_ids = {e["id"] for e in events if e["type"]["name"].startswith("Own Goal")}
    assert len(own_goal_ids) == 2  # "Own Goal Against" + "Own Goal For"
    goals = tables["goals"].filter(pl.col("match_id") == PORTUGAL_CZECH).sort("minute")
    assert not set(goals["goal_id"]) & own_goal_ids

    provod, conceicao = goals.iter_rows(named=True)
    assert (provod["team"], provod["opponent"]) == ("Czech Republic", "Portugal")
    assert (provod["score_before_team"], provod["score_before_opponent"]) == (0, 0)
    assert provod["game_state"] == "opener"
    assert not provod["is_winning_goal"]
    # Conceição 90+1': the 68' own goal made it 1-1, so this is the go-ahead winner.
    assert conceicao["player"] == "Francisco Fernandes Conceição"
    assert conceicao["team"] == "Portugal" and conceicao["minute"] == 91
    assert (conceicao["score_before_team"], conceicao["score_before_opponent"]) == (1, 1)
    assert conceicao["game_state"] == "go-ahead"
    assert conceicao["is_winning_goal"]


def test_score_states_and_single_winner(tables: dict[str, pl.DataFrame]) -> None:
    goals = tables["goals"].filter(pl.col("match_id") == NORWAY_NI).sort("period", "minute")
    assert goals["game_state"].to_list() == [
        "opener",
        "extends lead",
        "extends lead",
        "pulls one back",
        "extends lead",
    ]
    # Norway won 4-1: the 2nd goal (Maanum 12') put them ahead for good.
    winners = goals.filter("is_winning_goal")
    assert winners["player"].to_list() == ["Frida Maanum"]
    assert tables["goals"]["is_winning_goal"].sum() == 2  # Maanum + Conceição


def test_game_state_rule() -> None:
    assert game_state(0, 0) == "opener"
    assert game_state(2, 2) == "go-ahead"
    assert game_state(1, 2) == "equaliser"
    assert game_state(0, 2) == "pulls one back"
    assert game_state(3, 1) == "extends lead"


def test_match_metadata(tables: dict[str, pl.DataFrame]) -> None:
    goals = tables["goals"]
    women = goals.filter(pl.col("match_id") == NORWAY_NI)
    assert set(women["competition_gender"]) == {"female"}
    assert set(women["competition"]) == {"UEFA Women's Euro"}
    assert set(women["season"]) == {"2022"}
    men = goals.filter(pl.col("match_id") != NORWAY_NI)
    assert set(men["competition_gender"]) == {"male"}
    final = goals.filter(pl.col("match_id") == FINAL)
    assert set(final["competition_stage"]) == {"Final"}
    assert set(final["date"].cast(pl.String)) == {"2021-07-11"}
    assert dict(final.select("team", "opponent").iter_rows()) == {
        "England": "Italy",
        "Italy": "England",
    }


def test_penalty_and_360_flags(tables: dict[str, pl.DataFrame]) -> None:
    goals = tables["goals"]
    norway = goals.filter(pl.col("match_id") == NORWAY_NI)
    assert norway["is_penalty"].sum() == 1
    penalty = norway.filter("is_penalty").row(0, named=True)
    assert penalty["player"] == "Caroline Graham Hansen"
    assert penalty["shot_type"] == "Penalty" and penalty["set_piece_origin"] == "Penalty"
    assert goals["is_penalty"].sum() == 1
    assert norway["has_360"].all()
    assert goals.filter(pl.col("match_id") == FINAL)["has_360"].all()
    assert not goals.filter(pl.col("match_id") == PORTUGAL_CZECH)["has_360"].any()


def test_set_piece_origin(tables: dict[str, pl.DataFrame]) -> None:
    origin = dict(tables["goals"].select("player", "set_piece_origin").iter_rows())
    assert origin["Guro Reiten"] == "Direct Free Kick"  # shot.type Free Kick
    assert origin["Leonardo Bonucci"] == "Corner"
    assert origin["Julie Nelson"] == "Corner"
    assert origin["Julie Blakstad"] == "Throw-in"
    assert origin["Luke Shaw"] is None  # Regular Play
    assert origin["Frida Maanum"] is None
    # goal kicks and kick-offs are open play (docs/decisions.md)
    goals = tables["goals"]
    from_goal_kick = goals.filter(goals["play_pattern"].is_in(["From Goal Kick", "From Kick Off"]))
    assert from_goal_kick.height > 0
    assert from_goal_kick["set_piece_origin"].is_null().all()


def test_set_piece_origin_precedence() -> None:
    shot = {
        "type": {"name": "Shot"},
        "play_pattern": {"name": "From Free Kick"},
        "shot": {"type": {"name": "Open Play"}},
    }
    corner_pass = {"type": {"name": "Pass"}, "pass": {"type": {"name": "Corner"}}}
    plain_pass = {"type": {"name": "Pass"}, "pass": {}}
    assert set_piece_origin(shot, corner_pass) == "Corner"  # first pass wins
    assert set_piece_origin(shot, plain_pass) == "Free Kick"  # play_pattern fallback
    open_play = {**shot, "play_pattern": {"name": "From Counter"}}
    assert set_piece_origin(open_play, plain_pass) is None
    penalty = {**shot, "shot": {"type": {"name": "Penalty"}}}
    assert set_piece_origin(penalty, corner_pass) == "Penalty"  # shot.type wins


def test_goal_geometry(tables: dict[str, pl.DataFrame]) -> None:
    goals = tables["goals"]
    assert goals["start_x"].is_between(0, 120).all()
    assert goals["end_x"].is_between(0, 120).all()
    assert (goals["xg"] > 0).all()
    chain_len = dict(tables["goal_chain"].group_by("goal_id").len().iter_rows())
    assert {g: n for g, n in goals.select("goal_id", "chain_len").iter_rows()} == chain_len


# ---------------------------------------------------------------- chain


def _check_chains(goals: pl.DataFrame, chain: pl.DataFrame) -> None:
    matches = (FINAL, PORTUGAL_CZECH, NORWAY_NI)
    events_by_id = {e["id"]: e for mid in matches for e in raw.load_events(FIXTURE, mid)}
    for goal_id in goals["goal_id"]:
        steps = chain.filter(pl.col("goal_id") == goal_id).sort("seq")
        assert steps["seq"].to_list() == list(range(steps.height))
        last = steps.row(-1, named=True)
        assert last["event_type"] == "Shot" and last["event_id"] == goal_id
        assert last["t_offset_s"] == 0
        offsets = steps["t_offset_s"].to_list()
        assert all(t <= 0 for t in offsets)
        assert offsets == sorted(offsets)
        shot = events_by_id[goal_id]
        indices = []
        for event_id in steps["event_id"]:
            e = events_by_id[event_id]
            assert e["possession"] == shot["possession"]
            assert e["team"]["name"] == e["possession_team"]["name"] == shot["team"]["name"]
            assert e["type"]["name"] in {"Pass", "Carry", "Dribble", "Shot"}
            indices.append(e["index"])
        assert indices == sorted(indices) and indices[-1] == shot["index"]


def test_chain_ends_at_shot(tables: dict[str, pl.DataFrame]) -> None:
    _check_chains(tables["goals"], tables["goal_chain"])


def test_chain_end_points(tables: dict[str, pl.DataFrame]) -> None:
    chain = tables["goal_chain"]
    dribbles = chain.filter(pl.col("event_type") == "Dribble")
    assert (dribbles["x1"] == dribbles["x0"]).all()
    # A possession can hold an earlier, saved shot; compare the scoring shot only.
    shots = chain.filter(pl.col("event_id") == pl.col("goal_id"))
    goals = tables["goals"].select("goal_id", "end_x", "end_y")
    joined = shots.join(goals, on="goal_id")
    assert (joined["x1"] == joined["end_x"]).all() and (joined["y1"] == joined["end_y"]).all()
    passes = chain.filter(pl.col("event_type") == "Pass")
    assert passes.height > 0 and (passes["x1"] != passes["x0"]).any()


def test_chain_caps(tmp_path: Path) -> None:
    cfg, counts = _build(
        tmp_path, **{"extraction.max_chain_events": 3, "extraction.max_chain_seconds": 5}
    )
    gold = io.layer_dir(cfg, "gold")
    chain = io.read_table(gold / "goal_chain.parquet", GOLD_TABLES["goal_chain"])
    goals = io.read_table(gold / "goals.parquet", GOLD_TABLES["goals"])
    assert counts["goals"] == 9
    assert chain.group_by("goal_id").len()["len"].max() <= 3
    assert chain["t_offset_s"].min() >= -5
    _check_chains(goals, chain)


# ---------------------------------------------------------------- freeze


def test_freeze_frames(tables: dict[str, pl.DataFrame]) -> None:
    goals, freeze = tables["goals"], tables["goal_freeze"]
    czech = set(goals.filter(pl.col("match_id") == PORTUGAL_CZECH)["goal_id"])
    czech_rows = freeze.filter(pl.col("goal_id").is_in(czech))
    assert czech_rows.height > 0 and set(czech_rows["source"]) == {"shot"}

    shot_rows = freeze.filter(pl.col("source") == "shot")
    assert shot_rows["player"].is_not_null().all()
    assert not shot_rows["actor"].any()
    three_sixty = freeze.filter(pl.col("source") == "360")
    assert three_sixty["player"].is_null().all()
    # Each 360 frame marks exactly one shooter.
    assert set(three_sixty.group_by("goal_id").agg(pl.col("actor").sum())["actor"]) == {1}
    with_360 = set(goals.filter("has_360")["goal_id"])
    assert set(three_sixty["goal_id"]) == with_360

    # The penalty has no shot freeze-frame, only its 360 frame.
    penalty_id = goals.filter("is_penalty")["goal_id"].item()
    penalty_rows = freeze.filter(pl.col("goal_id") == penalty_id)
    assert set(penalty_rows["source"]) == {"360"}
    # Open-play shot freeze-frames include the opposing keeper.
    reiten_id = goals.filter(pl.col("player") == "Guro Reiten")["goal_id"].item()
    reiten = shot_rows.filter(pl.col("goal_id") == reiten_id)
    assert reiten.filter(pl.col("keeper") & ~pl.col("teammate")).height == 1


# ---------------------------------------------------------------- cards


def test_cards(tables: dict[str, pl.DataFrame]) -> None:
    goals = {r["goal_id"]: r for r in tables["goals"].iter_rows(named=True)}
    chain = tables["goal_chain"]
    for row in tables["goal_cards"].iter_rows(named=True):
        card = GoalCard(**row).content()
        goal = goals[card.goal_id]
        steps = chain.filter(pl.col("goal_id") == card.goal_id).sort("seq")
        assert card.score_before == (goal["score_before_team"], goal["score_before_opponent"])
        assert card.score_after == (card.score_before[0] + 1, card.score_before[1])
        assert len(card.chain) == goal["chain_len"] == steps.height
        assert card.chain[-1].type == "Shot"
        assert card.n_passes == (steps["event_type"] == "Pass").sum()
        assert card.chain_duration_s == pytest.approx(-steps["t_offset_s"].min(), abs=1e-3)
        assert card.player == goal["player"] and card.is_winning_goal == goal["is_winning_goal"]
    conceicao = next(
        GoalCard(**r).content()
        for r in tables["goal_cards"].iter_rows(named=True)
        if goals[r["goal_id"]]["player"] == "Francisco Fernandes Conceição"
    )
    assert conceicao.final_score == (2, 1)


def test_skip_and_force(built: tuple[Config, dict[str, int]]) -> None:
    cfg, counts = built
    goals_path = io.layer_dir(cfg, "gold") / "goals.parquet"
    mtime = goals_path.stat().st_mtime_ns
    assert build_gold(cfg, FIXTURE) == counts
    assert goals_path.stat().st_mtime_ns == mtime
    assert build_gold(cfg, FIXTURE, force=True) == counts


def test_turnover_inside_opponent_possession_keeps_the_run() -> None:
    def ev(i: int, kind: str, team: str) -> dict[str, object]:
        return {
            "id": f"e{i}",
            "index": i,
            "period": 1,
            "possession": 7,
            "timestamp": f"00:10:{i:02d}.000",
            "type": {"name": kind},
            "team": {"name": team},
            "possession_team": {"name": "Spain"},
        }

    events = [
        ev(1, "Pass", "Spain"),
        ev(2, "Ball Receipt*", "Spain"),
        ev(3, "Pressure", "Morocco"),
        ev(4, "Dribble", "Morocco"),
        ev(5, "Duel", "Spain"),
        ev(6, "Carry", "Morocco"),
        ev(7, "Shot", "Morocco"),
    ]
    chain = select_chain(events, events[-1], ["Pass", "Carry", "Dribble", "Shot"], 25, 60)
    assert [e["id"] for e in chain] == ["e4", "e6", "e7"]

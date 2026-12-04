"""Gold tables: goals, goal_chain, goal_freeze and goal_cards.

Gold reads raw match JSON (`transform/raw.py`), not silver, because it needs nested
fields a flat table drops: shot.freeze_frame and 360 frames (docs/decisions.md).
Matches are processed one at a time and only the small gold rows are kept, so memory
stays bounded on the full ~3,500-match open-data set.

Extraction rules:
- A goal is a Shot with outcome Goal outside `extraction.exclude_periods` (shootouts).
  Own goals are separate event types with no Shot, so they never become goal rows,
  but "Own Goal For" counts in the score, credited to the event's team.
- score_before counts the earlier scoring events of the match in (period, index) order.
- is_winning_goal: the team won the match (shootout excluded) and this goal put it
  ahead for good: the classic "winner", exactly one per won match. That is the goal
  that took the team to opponent_final + 1; later goals only extend the lead.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal, cast

import polars as pl

from xgalaxy.config import Config
from xgalaxy.transform import io, raw
from xgalaxy.transform.cards import goal_card
from xgalaxy.transform.chain import chain_rows, nested_name, select_chain, set_piece_origin
from xgalaxy.transform.schemas import (
    GameState,
    Goal,
    GoalCard,
    GoalChainEvent,
    GoalFreezePlayer,
)

logger = logging.getLogger(__name__)

TABLE_FILES: dict[str, str] = {
    "goals": "goals.parquet",
    "goal_chain": "goal_chain.parquet",
    "goal_freeze": "goal_freeze.parquet",
    "goal_cards": "goal_cards.parquet",
}
_MODELS: dict[str, type[Goal | GoalChainEvent | GoalFreezePlayer | GoalCard]] = {
    "goals": Goal,
    "goal_chain": GoalChainEvent,
    "goal_freeze": GoalFreezePlayer,
    "goal_cards": GoalCard,
}


@dataclass
class MatchGold:
    """Gold rows of one match."""

    goals: list[Goal] = field(default_factory=list)
    chain: list[GoalChainEvent] = field(default_factory=list)
    freeze: list[GoalFreezePlayer] = field(default_factory=list)
    cards: list[GoalCard] = field(default_factory=list)


def game_state(team_before: int, opponent_before: int) -> GameState:
    """Score situation the goal was scored in (see schemas.GameState)."""
    diff = team_before - opponent_before
    if diff > 0:
        return "extends lead"
    if diff == 0:
        return "opener" if team_before == 0 else "go-ahead"
    return "equaliser" if diff == -1 else "pulls one back"


def is_goal_shot(event: raw.RawEvent, exclude_periods: Sequence[int]) -> bool:
    return (
        nested_name(event, "type") == "Shot"
        and nested_name(event, "shot", "outcome") == "Goal"
        and event["period"] not in exclude_periods
    )


def _scoring_events(
    events: Sequence[raw.RawEvent], exclude_periods: Sequence[int]
) -> list[tuple[raw.RawEvent, str]]:
    """(event, credited team) for every goal that counts in the score, in match order.

    "Own Goal For" is credited to its own `team` (the beneficiary); its paired
    "Own Goal Against" is skipped so the own goal is counted once.
    """
    scoring: list[tuple[raw.RawEvent, str]] = []
    for e in sorted(events, key=lambda ev: (ev["period"], ev["index"])):
        if e["period"] in exclude_periods:
            continue
        if is_goal_shot(e, exclude_periods) or nested_name(e, "type") == "Own Goal For":
            scoring.append((e, cast(str, nested_name(e, "team"))))
    return scoring


def _freeze_rows(
    goal_id: str, shot: raw.RawEvent, frame: dict[str, Any] | None
) -> list[GoalFreezePlayer]:
    rows: list[GoalFreezePlayer] = []
    # Penalties (and some old matches) have no shot freeze-frame: zero "shot" rows.
    for p in shot.get("shot", {}).get("freeze_frame") or []:
        rows.append(
            GoalFreezePlayer(
                goal_id=goal_id,
                source="shot",
                player=nested_name(p, "player"),
                teammate=bool(p.get("teammate", False)),
                keeper=nested_name(p, "position") == "Goalkeeper",
                actor=False,
                x=float(p["location"][0]),
                y=float(p["location"][1]),
            )
        )
    for p in (frame or {}).get("freeze_frame") or []:
        rows.append(
            GoalFreezePlayer(
                goal_id=goal_id,
                source="360",
                player=None,
                teammate=bool(p.get("teammate", False)),
                keeper=bool(p.get("keeper", False)),
                actor=bool(p.get("actor", False)),
                x=float(p["location"][0]),
                y=float(p["location"][1]),
            )
        )
    return rows


def _gender(match: raw.RawMatch, genders: dict[tuple[int, int], str]) -> Literal["male", "female"]:
    gender = match.get("home_team", {}).get("home_team_gender") or genders.get(
        (match["competition"]["competition_id"], match["season"]["season_id"])
    )
    if gender not in ("male", "female"):
        raise ValueError(f"match {match['match_id']}: unknown competition gender {gender!r}")
    return cast(Literal["male", "female"], gender)


def extract_match(
    cfg: Config,
    match: raw.RawMatch,
    events: Sequence[raw.RawEvent],
    three_sixty: dict[str, dict[str, Any]] | None,
    gender: Literal["male", "female"],
) -> MatchGold:
    """All gold rows of one match. `events` must be sorted by index."""
    ex = cfg.extraction
    match_id = int(match["match_id"])
    home = match["home_team"]["home_team_name"]
    away = match["away_team"]["away_team_name"]

    scoring = _scoring_events(events, ex.exclude_periods)
    final: dict[str, int] = {home: 0, away: 0}
    for _, team in scoring:
        final[team] = final.get(team, 0) + 1

    out = MatchGold()
    running: dict[str, int] = {home: 0, away: 0}
    for event, team in scoring:
        if nested_name(event, "type") != "Shot":
            running[team] = running.get(team, 0) + 1
            continue
        opponent = away if team == home else home
        before_team, before_opp = running.get(team, 0), running.get(opponent, 0)
        running[team] = before_team + 1
        final_score = (final.get(team, 0), final.get(opponent, 0))

        goal_id: str = event["id"]
        shot = event["shot"]
        chain_events = select_chain(
            events, event, ex.chain_event_types, ex.max_chain_events, ex.max_chain_seconds
        )
        chain = chain_rows(goal_id, chain_events, event)
        frame = (three_sixty or {}).get(goal_id)
        end = shot["end_location"]
        goal = Goal(
            goal_id=goal_id,
            match_id=match_id,
            competition_id=int(match["competition"]["competition_id"]),
            competition=match["competition"]["competition_name"],
            season_id=int(match["season"]["season_id"]),
            season=match["season"]["season_name"],
            competition_gender=gender,
            competition_stage=match["competition_stage"]["name"],
            date=match["match_date"],
            team=team,
            opponent=opponent,
            player=cast(str, nested_name(event, "player")),
            minute=event["minute"],
            second=event["second"],
            period=event["period"],
            score_before_team=before_team,
            score_before_opponent=before_opp,
            game_state=game_state(before_team, before_opp),
            # The goal that took the team one past the opponent's final tally: from
            # here on the opponent never drew level again. Later goals extend the lead.
            is_winning_goal=final_score[0] > final_score[1] and before_team == final_score[1],
            xg=float(shot["statsbomb_xg"]),
            technique=cast(str, nested_name(shot, "technique")),
            body_part=cast(str, nested_name(shot, "body_part")),
            shot_type=cast(str, nested_name(shot, "type")),
            play_pattern=cast(str, nested_name(event, "play_pattern")),
            set_piece_origin=set_piece_origin(event, chain_events[0]),
            start_x=float(event["location"][0]),
            start_y=float(event["location"][1]),
            end_x=float(end[0]),
            end_y=float(end[1]),
            end_z=float(end[2]) if len(end) > 2 else None,
            is_penalty=nested_name(shot, "type") == "Penalty",
            has_360=frame is not None,
            chain_len=len(chain),
        )
        out.goals.append(goal)
        out.chain.extend(chain)
        out.freeze.extend(_freeze_rows(goal_id, event, frame))
        out.cards.append(goal_card(goal, chain, final_score))
    return out


def _gold_paths(cfg: Config) -> dict[str, Path]:
    gold = io.layer_dir(cfg, "gold")
    return {name: gold / filename for name, filename in TABLE_FILES.items()}


def build_gold(cfg: Config, source_root: Path, force: bool = False) -> dict[str, int]:
    """Build the four gold tables from raw JSON under `source_root`; rows per table.

    Skipped (counts read back from disk) when all four files exist and not `force`.
    """
    paths = _gold_paths(cfg)
    if not force and all(p.exists() for p in paths.values()):
        logger.info("gold tables exist; skipping (use --force to rebuild)")
        return {
            name: int(pl.scan_parquet(p).select(pl.len()).collect().item())
            for name, p in paths.items()
        }

    genders = {
        (int(c["competition_id"]), int(c["season_id"])): str(c["competition_gender"])
        for c in raw.load_competitions(source_root)
    }
    # Per-match frames are small; concatenating at the end keeps peak memory low
    # compared with holding every Pydantic row of the dataset.
    frames: dict[str, list[pl.DataFrame]] = {name: [] for name in TABLE_FILES}
    n_matches = 0
    for match in raw.iter_matches(source_root, cfg.curation.competition_genders):
        match_id = int(match["match_id"])
        events = raw.load_events(source_root, match_id)
        three_sixty = raw.load_three_sixty(source_root, match_id)
        rows = extract_match(cfg, match, events, three_sixty, _gender(match, genders))
        n_matches += 1
        if not rows.goals:
            continue
        for name, table_rows in (
            ("goals", rows.goals),
            ("goal_chain", rows.chain),
            ("goal_freeze", rows.freeze),
            ("goal_cards", rows.cards),
        ):
            frames[name].append(io.to_frame(table_rows, _MODELS[name]))

    counts: dict[str, int] = {}
    for name, path in paths.items():
        model = _MODELS[name]
        df = pl.concat(frames[name], how="vertical") if frames[name] else io.to_frame([], model)
        counts[name] = io.write_table(df, path, model).height
    logger.info("gold: %s matches -> %s", n_matches, counts)
    return counts

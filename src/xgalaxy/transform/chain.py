"""Goal build-up chains and set-piece origin, from raw StatsBomb events.

A chain is the scoring team's on-ball events in the shot's possession, up to and
including the shot, capped by count and by time (configs/default.yaml `extraction`).
The geometry view resamples these points, so every row needs a start and an end.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence

from xgalaxy.transform.raw import RawEvent, timestamp_seconds
from xgalaxy.transform.schemas import GoalChainEvent

logger = logging.getLogger(__name__)

# play_pattern -> restart it names. Goal kicks and kick-offs are deliberately open play:
# a long build-up that merely began with one is not a "set-piece goal" (docs/decisions.md).
# Patterns not listed (Regular Play, From Counter, From Keeper, Other) are open play.
_PLAY_PATTERN_ORIGIN: dict[str, str] = {
    "From Corner": "Corner",
    "From Free Kick": "Free Kick",
    "From Throw In": "Throw-in",
}

# pass.type values that are set-piece restarts (Recovery / Interception are not;
# Goal Kick / Kick Off are open play, as above).
_PASS_TYPE_ORIGIN: dict[str, str] = {
    "Corner": "Corner",
    "Free Kick": "Free Kick",
    "Throw-in": "Throw-in",
}

# shot.type values that make the shot itself the set piece.
_SHOT_TYPE_ORIGIN: dict[str, str] = {
    "Penalty": "Penalty",
    "Free Kick": "Direct Free Kick",
    "Corner": "Direct Corner",
    "Kick Off": "Direct Kick Off",
}


def nested_name(event: RawEvent, *keys: str) -> str | None:
    """Nested `{...: {"name": ...}}` lookup, None when any level is missing."""
    node: object = event
    for key in keys:
        if not isinstance(node, dict) or key not in node:
            return None
        node = node[key]
    if isinstance(node, dict):
        name = node.get("name")
        return name if isinstance(name, str) else None
    return None


def set_piece_origin(shot: RawEvent, first_chain_event: RawEvent) -> str | None:
    """Which restart the goal came from; None for open play.

    Precedence, most specific first:

    1. `shot.type` - the shot is the set piece: Penalty -> "Penalty",
       Free Kick -> "Direct Free Kick", Corner -> "Direct Corner",
       Kick Off -> "Direct Kick Off".
    2. The first chain event's `pass.type` when it is a restart (Corner, Free Kick,
       Throw-in): the chain literally starts with that restart,
       so it is the most direct evidence and wins over play_pattern.
    3. `play_pattern`: From Corner -> "Corner", From Free Kick -> "Free Kick",
       From Throw In -> "Throw-in". The possession began with that restart even if
       the chain was capped before reaching it.
    4. Anything else (Regular Play, From Counter, From Keeper, From Goal Kick,
       From Kick Off, Other) -> None.
    """
    shot_type = nested_name(shot, "shot", "type")
    if shot_type in _SHOT_TYPE_ORIGIN:
        return _SHOT_TYPE_ORIGIN[shot_type]
    if nested_name(first_chain_event, "type") == "Pass":
        pass_type = nested_name(first_chain_event, "pass", "type")
        if pass_type in _PASS_TYPE_ORIGIN:
            return _PASS_TYPE_ORIGIN[pass_type]
    play_pattern = nested_name(shot, "play_pattern")
    return _PLAY_PATTERN_ORIGIN.get(play_pattern or "")


# On-ball event types: one by the other team ends the scoring team's turnover run.
_ON_BALL_TYPES = frozenset({"Pass", "Carry", "Dribble", "Shot", "Ball Receipt*"})


def _turnover_run(
    possession: Sequence[RawEvent], shot_team: str | None, event_types: Sequence[str]
) -> list[RawEvent]:
    """The shooting team's own run inside a possession credited to the other team.

    StatsBomb sometimes keeps a possession with team A after team B wins the ball and
    scores quickly (e.g. a 40 m solo run after a dispossession). Walking back from the
    shot, keep the shooting team's chain events until the other team's last on-ball
    action; their pressures or duels in between do not break the run.
    """
    run: list[RawEvent] = []
    for event in reversed(possession):
        team = nested_name(event, "team")
        kind = nested_name(event, "type")
        if team != shot_team and kind in _ON_BALL_TYPES:
            break
        if team == shot_team and kind in event_types:
            run.append(event)
    return run[::-1]


def select_chain(
    events: Sequence[RawEvent],
    shot: RawEvent,
    event_types: Sequence[str],
    max_events: int,
    max_seconds: float,
) -> list[RawEvent]:
    """Raw events of the shot's build-up, ordered by index, ending at the shot.

    `events` must be the whole match sorted by index (raw.load_events). Events are
    kept when they share the shot's possession and period, belong to the shot's team
    (StatsBomb's possession_team; we also require event team == possession_team so a
    defender's touch inside the possession never enters the path), have a type in
    `event_types` and come no later than the shot. When the shooting team is not the
    possession team (a turnover StatsBomb did not split), see `_turnover_run`. Then
    only the last `max_events` remain, and any event more than `max_seconds` before
    the shot is dropped.
    """
    shot_index = shot["index"]
    shot_ts = timestamp_seconds(shot["timestamp"])
    shot_team = nested_name(shot, "team")
    in_possession = [
        e
        for e in events
        if e["index"] <= shot_index
        and e.get("possession") == shot["possession"]
        and e["period"] == shot["period"]
    ]
    if shot_team == nested_name(shot, "possession_team"):
        kept = [
            e
            for e in in_possession
            if nested_name(e, "team") == shot_team
            and nested_name(e, "possession_team") == shot_team
            and nested_name(e, "type") in event_types
        ]
    else:
        kept = _turnover_run(in_possession, shot_team, event_types)
    if not kept or kept[-1]["id"] != shot["id"]:
        logger.warning("shot %s not in its own possession chain; using shot only", shot["id"])
        kept = [shot]
    kept = kept[-max_events:]
    return [e for e in kept if shot_ts - timestamp_seconds(e["timestamp"]) <= max_seconds]


def _xy(location: object) -> tuple[float, float] | None:
    if isinstance(location, list) and len(location) >= 2:
        return float(location[0]), float(location[1])
    return None


def chain_rows(goal_id: str, chain: Sequence[RawEvent], shot: RawEvent) -> list[GoalChainEvent]:
    """One validated GoalChainEvent per chain event; seq 0 is the earliest."""
    shot_ts = timestamp_seconds(shot["timestamp"])
    rows: list[GoalChainEvent] = []
    for e in chain:
        event_type = nested_name(e, "type")
        start = _xy(e.get("location"))
        if start is None:
            # Pass/Carry/Dribble/Shot always carry a location upstream; skip defensively.
            logger.warning("chain event %s has no location; skipped", e["id"])
            continue
        detail_key = {"Pass": "pass", "Carry": "carry", "Shot": "shot"}.get(event_type or "")
        detail = e.get(detail_key, {}) if detail_key else {}
        # Dribbles have no end location: the ball path stays at the start point.
        end = _xy(detail.get("end_location")) or start
        pass_detail = e.get("pass", {}) if event_type == "Pass" else {}
        rows.append(
            GoalChainEvent(
                goal_id=goal_id,
                seq=len(rows),
                event_id=e["id"],
                event_type=event_type,  # validated against the Literal by Pydantic
                player=nested_name(e, "player"),
                x0=start[0],
                y0=start[1],
                x1=end[0],
                y1=end[1],
                # Clamp: a same-moment event can carry a timestamp a few ms after the shot.
                t_offset_s=min(0.0, timestamp_seconds(e["timestamp"]) - shot_ts),
                pass_type=nested_name(pass_detail, "type"),
                pass_height=nested_name(pass_detail, "height"),
                pass_cross=bool(pass_detail.get("cross", False)),
                pass_through_ball=bool(pass_detail.get("through_ball", False)),
                pass_cut_back=bool(pass_detail.get("cut_back", False)),
                under_pressure=bool(e.get("under_pressure", False)),
            )
        )
    return rows

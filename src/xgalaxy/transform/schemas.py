"""Pydantic contracts for the silver and gold tables.

Every stage that reads or writes these tables goes through these models (via
`xgalaxy.transform.io`), so a column rename or type change breaks loudly in one
place. Coordinates are StatsBomb pitch units (120 x 80), with the acting team
attacking toward x = 120.
"""

from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class _Row(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


# ---------------------------------------------------------------- silver


class SilverEvent(_Row):
    """One StatsBomb event, flattened. Partitioned by competition_id / season_id."""

    event_id: str
    match_id: int
    competition_id: int
    season_id: int
    index: int
    period: int
    timestamp_s: float = Field(description="Seconds since the start of the period")
    minute: int
    second: int
    type: str
    possession: int
    possession_team: str
    play_pattern: str
    team: str
    player: str | None
    position: str | None
    x: float | None
    y: float | None
    end_x: float | None
    end_y: float | None
    end_z: float | None
    duration: float | None
    under_pressure: bool
    pass_type: str | None
    pass_height: str | None
    pass_outcome: str | None = Field(description="None means the pass was completed")
    pass_cross: bool
    pass_through_ball: bool
    pass_cut_back: bool
    shot_xg: float | None
    shot_outcome: str | None
    shot_type: str | None
    shot_technique: str | None
    shot_body_part: str | None
    dribble_outcome: str | None


# ---------------------------------------------------------------- gold

GameState = Literal[
    "opener",  # 0-0 before the goal
    "go-ahead",  # level (not 0-0) before the goal
    "equaliser",  # one behind before the goal
    "pulls one back",  # two or more behind before the goal
    "extends lead",  # already ahead before the goal
]


class Goal(_Row):
    """One goal: a Shot whose outcome is Goal (no own goals, no shootouts)."""

    goal_id: str = Field(description="StatsBomb event uuid of the shot")
    match_id: int
    competition_id: int
    competition: str
    season_id: int
    season: str
    competition_gender: Literal["male", "female"]
    competition_stage: str
    date: dt.date
    team: str
    opponent: str
    player: str
    minute: int
    second: int
    period: int
    score_before_team: int = Field(
        description="Scoring team's goals before this one, own goals included"
    )
    score_before_opponent: int
    game_state: GameState
    is_winning_goal: bool = Field(description="Put the team ahead for good in a match it won")
    xg: float
    technique: str
    body_part: str
    shot_type: str
    play_pattern: str
    set_piece_origin: str | None = Field(
        description="From play_pattern and the first chain pass.type; None for open play"
    )
    start_x: float
    start_y: float
    end_x: float
    end_y: float
    end_z: float | None
    is_penalty: bool
    has_360: bool
    chain_len: int


class GoalChainEvent(_Row):
    """One event of a goal's build-up, ordered by seq; the last one is the shot."""

    goal_id: str
    seq: int = Field(ge=0)
    event_id: str
    event_type: Literal["Pass", "Carry", "Dribble", "Shot"]
    player: str | None
    x0: float
    y0: float
    x1: float = Field(description="End x; equals x0 for events without an end location")
    y1: float
    t_offset_s: float = Field(le=0, description="Seconds relative to the shot (shot = 0)")
    pass_type: str | None
    pass_height: str | None
    pass_cross: bool
    pass_through_ball: bool
    pass_cut_back: bool
    under_pressure: bool


class GoalFreezePlayer(_Row):
    """One player visible at the moment of the shot."""

    goal_id: str
    source: Literal["shot", "360"] = Field(
        description="shot = event shot.freeze_frame (named players); 360 = three-sixty frame"
    )
    player: str | None = Field(description="Named only in the shot freeze-frame")
    teammate: bool
    keeper: bool
    actor: bool = Field(description="The shooter (only marked in 360 frames)")
    x: float
    y: float


class CardChainStep(_Row):
    """One build-up step as written on the goal card."""

    type: Literal["Pass", "Carry", "Dribble", "Shot"]
    player: str | None
    pass_type: str | None
    pass_height: str | None
    cross: bool
    through_ball: bool
    cut_back: bool
    start: tuple[float, float]
    end: tuple[float, float]


class GoalCardContent(_Row):
    """The facts the LLM and the UI may use about a goal. Nothing else."""

    goal_id: str
    competition: str
    season: str
    competition_stage: str
    date: dt.date
    team: str
    opponent: str
    player: str
    minute: int
    score_before: tuple[int, int] = Field(description="(team, opponent)")
    score_after: tuple[int, int]
    final_score: tuple[int, int] = Field(description="(team, opponent) at full time")
    game_state: GameState
    is_winning_goal: bool
    xg: float
    technique: str
    body_part: str
    shot_type: str
    play_pattern: str
    set_piece_origin: str | None
    is_penalty: bool
    chain: list[CardChainStep]
    chain_duration_s: float
    n_passes: int


class GoalCard(_Row):
    """Stored row: the card serialized as JSON (GoalCardContent.model_dump_json())."""

    goal_id: str
    card_json: str

    def content(self) -> GoalCardContent:
        return GoalCardContent.model_validate_json(self.card_json)


GOLD_TABLES: dict[str, type[_Row]] = {
    "goals": Goal,
    "goal_chain": GoalChainEvent,
    "goal_freeze": GoalFreezePlayer,
    "goal_cards": GoalCard,
}

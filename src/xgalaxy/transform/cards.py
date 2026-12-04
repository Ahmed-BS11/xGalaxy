"""Goal cards: the deterministic facts the LLM and the UI may use about a goal.

Built only from the gold Goal row and its chain, so the semantic view can never
see a fact that gold does not hold.
"""

from __future__ import annotations

from collections.abc import Sequence

from xgalaxy.transform.schemas import CardChainStep, Goal, GoalCard, GoalCardContent, GoalChainEvent


def card_content(
    goal: Goal, chain: Sequence[GoalChainEvent], final_score: tuple[int, int]
) -> GoalCardContent:
    """Card for one goal; `final_score` is (team, opponent), shootout excluded."""
    ordered = sorted(chain, key=lambda c: c.seq)
    steps = [
        CardChainStep(
            type=c.event_type,
            player=c.player,
            pass_type=c.pass_type,
            pass_height=c.pass_height,
            cross=c.pass_cross,
            through_ball=c.pass_through_ball,
            cut_back=c.pass_cut_back,
            start=(c.x0, c.y0),
            end=(c.x1, c.y1),
        )
        for c in ordered
    ]
    # The shot is at offset 0, so the earliest offset is the build-up length.
    duration = -min((c.t_offset_s for c in ordered), default=0.0)
    return GoalCardContent(
        goal_id=goal.goal_id,
        competition=goal.competition,
        season=goal.season,
        competition_stage=goal.competition_stage,
        date=goal.date,
        team=goal.team,
        opponent=goal.opponent,
        player=goal.player,
        minute=goal.minute,
        score_before=(goal.score_before_team, goal.score_before_opponent),
        score_after=(goal.score_before_team + 1, goal.score_before_opponent),
        final_score=final_score,
        game_state=goal.game_state,
        is_winning_goal=goal.is_winning_goal,
        xg=goal.xg,
        technique=goal.technique,
        body_part=goal.body_part,
        shot_type=goal.shot_type,
        play_pattern=goal.play_pattern,
        set_piece_origin=goal.set_piece_origin,
        is_penalty=goal.is_penalty,
        chain=steps,
        chain_duration_s=round(duration, 3),
        n_passes=sum(1 for c in ordered if c.event_type == "Pass"),
    )


def goal_card(
    goal: Goal, chain: Sequence[GoalChainEvent], final_score: tuple[int, int]
) -> GoalCard:
    """Stored card row: the content serialized as JSON."""
    content = card_content(goal, chain, final_score)
    return GoalCard(goal_id=goal.goal_id, card_json=content.model_dump_json())

"""Deterministic card text: the full and masked goal cards, and the template baseline.

The LLM sees only what `card_payload` returns, so this module is where the
"no fact outside the card" rule and the masking rule are enforced. The masked
card drops every field that is (or reveals) an eval label: technique, body part,
shot type, play pattern, set-piece origin, the penalty flag, and each chain
pass's `pass_type` (Corner, Free Kick, Throw-in, Kick Off, Goal Kick restate the
play pattern). The template baseline is a plain f-string over the same payload,
with no LLM, used as the fallback and as an ablation row.
"""

from __future__ import annotations

import json
from typing import Any, Literal

from xgalaxy.transform.schemas import CardChainStep, GoalCardContent

Variant = Literal["full", "masked", "template"]
LlmVariant = Literal["full", "masked"]
VARIANTS: tuple[Variant, ...] = ("full", "masked", "template")
LLM_VARIANTS: tuple[LlmVariant, ...] = ("full", "masked")


def _score(score: tuple[int, int]) -> str:
    return f"{score[0]}-{score[1]}"


# Set-piece origins where the shot is the first touch: nobody assisted it.
DIRECT_ORIGINS = frozenset({"Penalty", "Direct Free Kick", "Direct Corner"})


def assister(card: GoalCardContent) -> str | None:
    """Player of the last pass before the shot, if the scorer received it.

    Every event after that pass must be the scorer's (carries, dribbles, the shot),
    so a pass followed by someone else's touch is not an assist. None for solo
    goals (no pass, or the scorer's own last pass), penalties and direct set pieces.
    """
    if card.is_penalty or card.set_piece_origin in DIRECT_ORIGINS:
        return None
    steps = card.chain[:-1]  # the last step is the shot
    last_pass = max((i for i, s in enumerate(steps) if s.type == "Pass"), default=None)
    if last_pass is None:
        return None
    passer = steps[last_pass].player
    after = steps[last_pass + 1 :]
    if passer is None or passer == card.player or any(s.player != card.player for s in after):
        return None
    return passer


def _step_text(step: CardChainStep, masked: bool) -> str:
    """One build-up step as a short line; coordinates rounded to whole pitch units."""
    who = step.player or "unknown player"
    text = (
        f"{step.type} by {who} ({step.start[0]:.0f},{step.start[1]:.0f})"
        f" -> ({step.end[0]:.0f},{step.end[1]:.0f})"
    )
    attrs: list[str] = []
    if step.pass_height:
        attrs.append(step.pass_height.lower())
    if step.pass_type and not masked:
        attrs.append(step.pass_type.lower())
    if step.cross:
        attrs.append("cross")
    if step.through_ball:
        attrs.append("through ball")
    if step.cut_back:
        attrs.append("cutback")
    return text + (f" [{', '.join(attrs)}]" if attrs else "")


def card_payload(card: GoalCardContent, masked: bool) -> dict[str, Any]:
    """The facts sent to the LLM for one goal, as a JSON-ready dict."""
    payload: dict[str, Any] = {
        "goal_id": card.goal_id,
        "competition": card.competition,
        "season": card.season,
        "stage": card.competition_stage,
        "date": card.date.isoformat(),
        "team": card.team,
        "opponent": card.opponent,
        "scorer": card.player,
        "minute": card.minute,
        "score_before": _score(card.score_before),
        "score_after": _score(card.score_after),
        "final_score": _score(card.final_score),
        "game_state": card.game_state,
        "winning_goal": card.is_winning_goal,
        "xg": round(card.xg, 2),
    }
    if not masked:
        # Names are search keys, so the full card (which powers search) states the
        # assister explicitly; the masked card leaves it to the chain.
        payload["assister"] = assister(card)
        payload |= {
            "technique": card.technique,
            "body_part": card.body_part,
            "shot_type": card.shot_type,
            "play_pattern": card.play_pattern,
            "set_piece_origin": card.set_piece_origin,
            "penalty": card.is_penalty,
        }
    payload |= {
        "build_up_seconds": round(card.chain_duration_s, 1),
        "passes": card.n_passes,
        "chain": [_step_text(s, masked) for s in card.chain],
    }
    return payload


def card_text(card: GoalCardContent, masked: bool) -> str:
    """Compact, key-ordered JSON of the payload (stable across runs)."""
    return json.dumps(card_payload(card, masked), ensure_ascii=False, separators=(",", ":"))


def _ordinal(n: int) -> str:
    suffix = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"


def _count(n: int, singular: str, plural: str) -> str:
    return f"{n} {singular if n == 1 else plural}"


def _build_up_phrase(card: GoalCardContent) -> str:
    passes = sum(1 for s in card.chain if s.type == "Pass")
    carries = sum(1 for s in card.chain if s.type in ("Carry", "Dribble"))
    features = [
        name
        for name, present in (
            ("a through ball", any(s.through_ball for s in card.chain)),
            ("a cross", any(s.cross and not s.cut_back for s in card.chain)),
            ("a cutback", any(s.cut_back for s in card.chain)),
        )
        if present
    ]
    n_passes = _count(passes, "pass", "passes")
    n_carries = _count(carries, "carry or dribble", "carries or dribbles")
    move = f"a move of {n_passes} and {n_carries} over {card.chain_duration_s:.0f} seconds"
    return move + (f", including {' and '.join(features)}" if features else "")


def template_text(card: GoalCardContent, masked: bool) -> str:
    """Plain f-string description: the no-LLM baseline and the fallback."""
    text = (
        f"{card.player} scored for {card.team} against {card.opponent} in the "
        f"{_ordinal(card.minute)} minute ({card.competition} {card.season}, "
        f"{card.competition_stage}), making it {_score(card.score_after)}; "
        f"the goal came from {_build_up_phrase(card)}, from a chance worth "
        f"{card.xg:.2f} xG."
    )
    if not masked:
        origin = card.set_piece_origin or card.play_pattern
        text += (
            f" Shot: {card.technique.lower()} with the {card.body_part.lower()}"
            f" ({card.shot_type.lower()}, {origin.lower()})."
        )
    return text

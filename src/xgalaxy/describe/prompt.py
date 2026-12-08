"""Prompt text for goal descriptions (versioned by `semantic.prompt_version`).

Any change to the wording here, to the card text or to the tag vocabulary must
bump the prompt version, because the response cache is keyed on it.
"""

from __future__ import annotations

from collections.abc import Sequence

from xgalaxy.describe.cards import LlmVariant
from xgalaxy.describe.schema import tags_for

_SYSTEM = """\
You write short football (soccer) goal descriptions in the voice of a TV pundit.

You receive a JSON list of goal cards. For EACH card return one item with:
- "goal_id": copied exactly from the card,
- "description": 1 to 2 sentences describing the goal,
- "tags": 2 to 6 tags chosen only from this list: {tags}.

Rules:
- Use ONLY facts stated in the card. Do not add anything that is not there: no
  assists or players outside the chain, no saves, deflections, weather, crowd,
  distances in metres or yards, shot placement, or match events outside the card.
- You may interpret the chain: pitch coordinates are (x, y) on a 120 x 80 pitch,
  the scoring team attacks toward x = 120, and the goal mouth is at x = 120, y = 40.
- "xg" is the chance quality from 0 to 1 (high means an easy chance).
- Use player and team names as written in the card.{masked_rule}
- Return one item per card, in the same order, and nothing else.
"""

_MASKED_RULE = """
- These cards omit how the ball was struck and how the move started. Never
  mention or guess the body part, the shot technique, penalties, corners, free
  kicks, throw-ins, kick-offs, goal kicks, set pieces or counter-attacks."""


def system_prompt(variant: LlmVariant) -> str:
    return _SYSTEM.format(
        tags=", ".join(f'"{t}"' for t in tags_for(variant)),
        masked_rule=_MASKED_RULE if variant == "masked" else "",
    )


def user_prompt(card_texts: Sequence[str]) -> str:
    """The cards of one request, as a JSON list (each item is already compact JSON)."""
    cards = ",\n".join(card_texts)
    return f"Goal cards ({len(card_texts)}):\n[\n{cards}\n]"

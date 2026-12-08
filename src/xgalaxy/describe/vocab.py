"""Fixed tag vocabulary and the label words the masked variant must never contain.

The vocabulary is a module constant, not config: it is part of the prompt, so
changing it means bumping `semantic.prompt_version` (cached answers were produced
against the old list). A closed list keeps tags comparable across goals, lets the
response schema enforce them as an enum, and makes tag-based search predictable.
"""

from __future__ import annotations

import re

# Tags that restate an eval label (technique, body part, shot type, play pattern
# or set-piece origin). Only the full variant may use them: the masked card has
# no such fields, so a masked answer carrying one would be a guess or a leak.
LABEL_TAGS: tuple[str, ...] = (
    "header",
    "diving header",
    "volley",
    "half volley",
    "lob",
    "overhead kick",
    "backheel",
    "left foot",
    "right foot",
    "penalty",
    "direct free kick",
    "free kick",
    "corner",
    "throw-in",
    "set piece",
    "counter-attack",
)

# Tags derived from the build-up, the shot position and the match context, all
# of which both card variants carry.
CONTEXT_TAGS: tuple[str, ...] = (
    "solo run",
    "dribble",
    "long build-up",
    "short passing",
    "quick break",
    "direct",
    "long ball",
    "switch of play",
    "through ball",
    "cross",
    "cutback",
    "first-time finish",
    "close range",
    "long range",
    "tight angle",
    "opener",
    "equaliser",
    "go-ahead goal",
    "extends lead",
    "consolation",
    "winning goal",
    "early goal",
    "late goal",
    "knockout stage",
    "final",
)

FULL_TAGS: tuple[str, ...] = CONTEXT_TAGS + LABEL_TAGS
MASKED_TAGS: tuple[str, ...] = CONTEXT_TAGS

# Words that name an eval label in free text. A masked description containing one
# is rejected (then retried, then replaced by the template), so the masked vectors
# that feed fusion cannot encode the labels the eval tries to recover.
MASKED_FORBIDDEN_TERMS: tuple[str, ...] = (
    "head",
    "header",
    "headed",
    "heads",
    "nod",
    "nodded",
    "volley",
    "volleyed",
    "half-volley",
    "half volley",
    "lob",
    "lobbed",
    "chip",
    "chipped",
    "overhead",
    "bicycle",
    "scissor",
    "backheel",
    "back-heel",
    "back heel",
    "left foot",
    "left-foot",
    "left-footed",
    "right foot",
    "right-foot",
    "right-footed",
    "penalty",
    "spot kick",
    "spot-kick",
    "free kick",
    "free-kick",
    "corner",
    "throw-in",
    "throw in",
    "set piece",
    "set-piece",
    "counter",
    "counter-attack",
    "counterattack",
    "kick-off",
    "goal kick",
)

# Facts no card can hold (the card has no keeper, ball flight or net position).
# Any description using one is rejected in both variants as a likely hallucination.
UNSUPPORTED_TERMS: tuple[str, ...] = (
    "keeper",
    "goalkeeper",
    "save",
    "saved",
    "deflected",
    "deflection",
    "post",
    "crossbar",
    "woodwork",
    "top corner",
    "bottom corner",
)


def _word_pattern(terms: tuple[str, ...]) -> re.Pattern[str]:
    alternatives = "|".join(re.escape(t) for t in sorted(terms, key=len, reverse=True))
    return re.compile(rf"\b({alternatives})\b", re.IGNORECASE)


_UNSUPPORTED_RE = _word_pattern(UNSUPPORTED_TERMS)
_FORBIDDEN_RE = _word_pattern(MASKED_FORBIDDEN_TERMS)


def unsupported_terms_in(text: str) -> list[str]:
    """Words for facts that no card holds."""
    return [m.group(0).lower() for m in _UNSUPPORTED_RE.finditer(text)]


def forbidden_terms_in(text: str) -> list[str]:
    """Label words found in `text` (lower-cased, in order of appearance)."""
    return [m.group(0).lower() for m in _FORBIDDEN_RE.finditer(text)]

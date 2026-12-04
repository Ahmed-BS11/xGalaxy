"""Pydantic contracts for LLM descriptions and the stored description rows.

`DescriptionItem` validates one goal's answer from the model; the JSON schema sent
as the response format is built from the same vocabulary, so the model is
constrained up front and checked again on the way in. `DescriptionRow` is the
gold table `goal_descriptions.parquet`, one row per goal and variant.
"""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator

from xgalaxy.describe.cards import LlmVariant, Variant
from xgalaxy.describe.vocab import (
    FULL_TAGS,
    MASKED_TAGS,
    forbidden_terms_in,
    unsupported_terms_in,
)

DESCRIPTIONS_TABLE = "goal_descriptions"

# A sentence ends at . ! or ? followed by whitespace and a capital letter, so
# "1-0." ends one but decimals such as "0.35 xG" do not.
_SENTENCE_BREAK = re.compile(r"(?<=[.!?])\s+(?=[A-Z])")


def count_sentences(text: str) -> int:
    return len([s for s in _SENTENCE_BREAK.split(text.strip()) if s])


def tags_for(variant: LlmVariant) -> tuple[str, ...]:
    return FULL_TAGS if variant == "full" else MASKED_TAGS


class DescriptionItem(BaseModel):
    """One goal's answer. Validate with context {"variant": ..., "max_sentences": ...}."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    goal_id: str
    description: str = Field(min_length=1)
    tags: list[str]

    @field_validator("description")
    @classmethod
    def _description(cls, value: str, info: ValidationInfo) -> str:
        ctx = info.context or {}
        value = value.strip()
        if not value:
            raise ValueError("empty description")
        max_sentences = int(ctx.get("max_sentences", 2))
        if count_sentences(value) > max_sentences:
            raise ValueError(f"more than {max_sentences} sentences")
        if found := unsupported_terms_in(value):
            raise ValueError(f"facts not in the card: {', '.join(found)}")
        if ctx.get("variant") == "masked" and (found := forbidden_terms_in(value)):
            raise ValueError(f"masked description names a label: {', '.join(found)}")
        return value

    @field_validator("tags")
    @classmethod
    def _tags(cls, value: list[str], info: ValidationInfo) -> list[str]:
        ctx = info.context or {}
        allowed = set(tags_for(ctx.get("variant", "full")))
        unknown = [t for t in value if t not in allowed]
        if unknown:
            raise ValueError(f"tags outside the vocabulary: {unknown}")
        if len(set(value)) != len(value):
            raise ValueError("duplicate tags")
        return value


def response_json_schema(variant: LlmVariant) -> dict[str, Any]:
    """Response format for one request: {"items": [DescriptionItem, ...]}."""
    item = {
        "type": "object",
        "properties": {
            "goal_id": {"type": "string"},
            "description": {"type": "string"},
            "tags": {"type": "array", "items": {"type": "string", "enum": list(tags_for(variant))}},
        },
        "required": list(DescriptionItem.model_fields),
        "additionalProperties": False,
    }
    return {
        "type": "object",
        "properties": {"items": {"type": "array", "items": item}},
        "required": ["items"],
        "additionalProperties": False,
    }


class DescriptionRow(BaseModel):
    """Stored text for one goal and variant; `source` says where it came from.

    `tags` are the LLM's vocabulary tags (empty for template rows). `scorer` and
    `assister` are derived from the card, never from the LLM, and only the full
    variant puts them into its embedded text (see `embedding_text`).
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    goal_id: str
    variant: Variant
    text: str = Field(min_length=1)
    tags: list[str]
    scorer: str
    assister: str | None = Field(description="Passer of the ball the scorer finished")
    source: Literal["llm", "template"]
    prompt_version: str | None = Field(description="None for template rows")
    model: str | None = Field(description="None for template rows")
    fallback_reason: str | None = Field(
        description="Why an LLM variant fell back to the template; None otherwise"
    )

    def search_tags(self) -> list[str]:
        """Vocabulary tags plus the name tags (scorer, assister)."""
        names = [self.scorer] + ([self.assister] if self.assister else [])
        return [*self.tags, *names]

    def embedding_text(self) -> str:
        """Text that gets embedded: the description plus its tags.

        Only the full variant (search) carries the name tags; masked and template
        feed fusion and the ablation, where player identity would pull goals
        together by who scored rather than how.
        """
        tags = self.search_tags() if self.variant == "full" else self.tags
        return f"{self.text} Tags: {', '.join(tags)}." if tags else self.text

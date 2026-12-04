"""Describe every goal in three variants and persist them as a gold table.

full and masked come from the LLM (through `xgalaxy.llm.client`); any goal the
LLM cannot answer validly falls back to the template text, logged per goal and
recorded in the row (`source="template"`, `fallback_reason`). The template
variant is always the masked f-string baseline, so the ablation compares like
with like against the masked LLM text (a full-card template would leak the eval
labels). The dry-run estimate lives here too, since it needs the same requests.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Sequence
from pathlib import Path
from typing import Any, Literal

from xgalaxy.config import Config
from xgalaxy.describe.cards import LLM_VARIANTS, LlmVariant, assister, card_text, template_text
from xgalaxy.describe.prompt import system_prompt, user_prompt
from xgalaxy.describe.schema import (
    DESCRIPTIONS_TABLE,
    DescriptionItem,
    DescriptionRow,
    response_json_schema,
)
from xgalaxy.llm.client import LLMClient, LLMError, MissingApiKeyError, RetryableError
from xgalaxy.llm.client import cost_usd as price
from xgalaxy.llm.costs import VariantEstimate
from xgalaxy.transform import io
from xgalaxy.transform.schemas import GoalCard, GoalCardContent

logger = logging.getLogger(__name__)

# Requests sent to the token-count endpoint to calibrate the dry-run estimate.
COUNT_SAMPLE_REQUESTS = 3


def load_cards(cfg: Config, limit: int | None = None) -> list[GoalCardContent]:
    """Gold goal cards in table order; `limit` keeps the first N."""
    df = io.read_table(io.layer_dir(cfg, "gold") / "goal_cards.parquet", GoalCard)
    if limit is not None:
        df = df.head(limit)
    return [GoalCard.model_validate(r).content() for r in df.iter_rows(named=True)]


def descriptions_path(cfg: Config) -> Path:
    return io.layer_dir(cfg, "gold") / f"{DESCRIPTIONS_TABLE}.parquet"


def _validator(cfg: Config, variant: LlmVariant) -> Any:
    context = {"variant": variant, "max_sentences": cfg.semantic.description_max_sentences}

    def validate(item: dict[str, Any]) -> DescriptionItem:
        return DescriptionItem.model_validate(item, context=context)

    return validate


def _template_row(card: GoalCardContent, variant: str, reason: str | None) -> DescriptionRow:
    return DescriptionRow(
        goal_id=card.goal_id,
        variant=variant,  # type: ignore[arg-type]
        text=template_text(card, masked=variant != "full"),
        tags=[],
        scorer=card.player,
        assister=assister(card),
        source="template",
        prompt_version=None,
        model=None,
        fallback_reason=reason,
    )


def describe_goals(
    cfg: Config, cards: Sequence[GoalCardContent], client: LLMClient
) -> list[DescriptionRow]:
    """Rows for every card in the full, masked and template variants."""
    rows: list[DescriptionRow] = []
    for variant in LLM_VARIANTS:
        masked = variant == "masked"
        items = {c.goal_id: card_text(c, masked) for c in cards}
        result = client.generate_items(
            variant,
            system_prompt(variant),
            items,
            user_prompt,
            response_json_schema(variant),
            _validator(cfg, variant),
        )
        outputs, failures = result.outputs, result.failures
        for card in cards:
            out = outputs.get(card.goal_id)
            if out is None:
                reason = failures.get(card.goal_id, "no answer")
                logger.info("goal %s (%s): template fallback: %s", card.goal_id, variant, reason)
                rows.append(_template_row(card, variant, reason))
                continue
            rows.append(
                DescriptionRow(
                    goal_id=card.goal_id,
                    variant=variant,
                    text=out["description"],
                    tags=out["tags"],
                    scorer=card.player,
                    assister=assister(card),
                    source="llm",
                    prompt_version=cfg.semantic.prompt_version,
                    model=cfg.semantic.description_model,
                    fallback_reason=None,
                )
            )
        fallbacks = sum(1 for r in rows if r.variant == variant and r.source == "template")
        if fallbacks:
            logger.warning(
                "%s: %s of %s goals use the template fallback", variant, fallbacks, len(cards)
            )
    rows.extend(_template_row(c, "template", None) for c in cards)
    return rows


def write_descriptions(cfg: Config, rows: Sequence[DescriptionRow]) -> Path:
    path = descriptions_path(cfg)
    io.write_table(list(rows), path, DescriptionRow)
    return path


def read_descriptions(cfg: Config) -> list[DescriptionRow]:
    df = io.read_table(descriptions_path(cfg), DescriptionRow)
    return [DescriptionRow.model_validate(r) for r in df.iter_rows(named=True)]


def estimate(
    cfg: Config, cards: Sequence[GoalCardContent], client: LLMClient
) -> list[VariantEstimate]:
    """Tokens and USD for the goals without a cached answer; calls nothing billable.

    Best source first: measured tokens per goal card from earlier requests in the
    ledger (they include the response schema and thinking tokens, which a token
    count cannot see); else a few rendered requests sent to the free token-count
    endpoint, scaled by characters; else a fixed characters-per-token ratio.
    """
    sem = cfg.semantic
    size = max(1, sem.cards_per_request)
    ledger = client.ledger()
    out: list[VariantEstimate] = []
    for variant in LLM_VARIANTS:
        validate = _validator(cfg, variant)
        system = system_prompt(variant)
        pending = [c for c in cards if client.cached(variant, c.goal_id, validate) is None]
        texts = [card_text(c, variant == "masked") for c in pending]
        chunks = [texts[i : i + size] for i in range(0, len(texts), size)]
        measured = [r for r in ledger if r.variant == variant]
        n_measured = sum(r.n_items for r in measured)
        source: Literal["ledger", "count_tokens", "heuristic"]
        if n_measured:
            per_card_in = sum(r.input_tokens for r in measured) / n_measured
            per_card_out = sum(r.output_tokens for r in measured) / n_measured
            input_tokens = math.ceil(per_card_in * len(pending))
            output_tokens = math.ceil(per_card_out * len(pending))
            source = "ledger"
        else:
            input_tokens, source = _counted_input_tokens(cfg, client, system, chunks)
            output_tokens = len(pending) * sem.estimate_output_tokens_per_card
        out.append(
            VariantEstimate(
                variant=variant,
                goals=len(cards),
                cached_goals=len(cards) - len(pending),
                requests=len(chunks),
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                cost_usd=round(price(sem, input_tokens, output_tokens), 4),
                token_source=source,
            )
        )
    return out


def _counted_input_tokens(
    cfg: Config, client: LLMClient, system: str, chunks: Sequence[Sequence[str]]
) -> tuple[int, Literal["count_tokens", "heuristic"]]:
    requests = [system + "\n\n" + user_prompt(chunk) for chunk in chunks]
    chars = sum(len(r) for r in requests)
    if client.backend is not None and requests:
        sample = chunks[:COUNT_SAMPLE_REQUESTS]
        try:
            counted = sum(client.count_tokens(system, user_prompt(c)) for c in sample)
        except (LLMError, RetryableError, MissingApiKeyError) as exc:
            logger.warning("token count unavailable (%s); using the heuristic", exc)
        else:
            sample_chars = sum(len(r) for r in requests[: len(sample)])
            return math.ceil(chars * counted / sample_chars), "count_tokens"
    return math.ceil(chars / cfg.semantic.estimate_chars_per_token), "heuristic"

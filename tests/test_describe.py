"""Goal descriptions on the 3-match fixture: card masking, templates, assister rule, validation."""

from __future__ import annotations

import json
import logging
import shutil
from pathlib import Path

import pytest
from pydantic import ValidationError

from conftest import EchoBackend
from xgalaxy.config import Config, load_config
from xgalaxy.describe.cards import assister, card_payload, card_text, template_text
from xgalaxy.describe.generate import describe_goals, estimate, load_cards
from xgalaxy.describe.prompt import system_prompt, user_prompt
from xgalaxy.describe.schema import (
    DescriptionItem,
    DescriptionRow,
    count_sentences,
    response_json_schema,
)
from xgalaxy.describe.vocab import (
    FULL_TAGS,
    LABEL_TAGS,
    MASKED_TAGS,
    forbidden_terms_in,
    unsupported_terms_in,
)
from xgalaxy.llm.client import LLMClient
from xgalaxy.transform.gold import build_gold
from xgalaxy.transform.schemas import GoalCardContent

FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"
FIXTURE_LLM = Path(__file__).parent / "fixtures" / "llm"
LABEL_KEYS = {"technique", "body_part", "shot_type", "play_pattern", "set_piece_origin", "penalty"}


@pytest.fixture(scope="module")
def gold(tmp_path_factory: pytest.TempPathFactory) -> Config:
    cfg = load_config(overrides={"paths.data_dir": str(tmp_path_factory.mktemp("gold"))})
    build_gold(cfg, FIXTURE)
    return cfg


@pytest.fixture(scope="module")
def cards(gold: Config) -> dict[str, GoalCardContent]:
    return {c.player: c for c in load_cards(gold)}


def recorded_model() -> str:
    (model,) = [p.name for p in FIXTURE_LLM.iterdir() if p.is_dir()]
    return model


def install_recorded_cache(cache_dir: Path) -> None:
    shutil.copytree(FIXTURE_LLM / recorded_model(), cache_dir / recorded_model())


def test_fixture_has_seven_cards(cards):
    assert len(cards) == 7


def test_masked_payload_drops_every_label(cards):
    for card in cards.values():
        full, masked = card_payload(card, masked=False), card_payload(card, masked=True)
        assert set(full) >= LABEL_KEYS
        assert not LABEL_KEYS & set(masked)
        assert "assister" in full and "assister" not in masked
        assert masked["scorer"] == card.player
        assert not forbidden_terms_in(card_text(card, masked=True).replace(card.player, ""))


def test_masked_chain_hides_pass_type(cards):
    corner = cards["Moisés Isaac Caicedo Corozo"]
    assert "corner" in card_text(corner, masked=False).lower()
    assert "corner" not in card_text(corner, masked=True).lower()


def test_card_text_is_deterministic_compact_json(cards):
    card = cards["Luke Shaw"]
    text = card_text(card, masked=False)
    assert text == card_text(card, masked=False)
    assert json.loads(text)["assister"] == "Kieran Trippier"
    assert "\n" not in text


@pytest.mark.parametrize(
    ("scorer", "expected"),
    [
        ("Luke Shaw", "Kieran Trippier"),  # pass, carry by the passer, pass, shot
        ("Francisco Fernandes Conceição", "Pedro Lomba Neto"),
        ("Lukáš Provod", "Vladimír Coufal"),
        ("Kalidou Koulibaly", "Idrissa Gana Gueye"),  # indirect free kick still assisted
        ("Ismaïla Sarr", None),  # penalty
        ("Leonardo Bonucci", None),  # rebound: a teammate's shot came between
        ("Moisés Isaac Caicedo Corozo", None),  # rebound after a corner
    ],
)
def test_assister_rule(cards, scorer, expected):
    assert assister(cards[scorer]) == expected


def test_assister_none_for_solo_and_direct_set_pieces(cards):
    shaw = cards["Luke Shaw"]
    solo = shaw.model_copy(update={"chain": shaw.chain[-1:]})
    assert assister(solo) is None
    own_pass = shaw.model_copy(update={"player": "Kieran Trippier"})
    assert assister(own_pass) is None  # the scorer's own last pass
    direct = shaw.model_copy(update={"set_piece_origin": "Direct Free Kick"})
    assert assister(direct) is None


def test_templates(cards):
    sarr = cards["Ismaïla Sarr"]
    masked = template_text(sarr, masked=True)
    full = template_text(sarr, masked=False)
    assert masked.startswith("Ismaïla Sarr scored for Senegal against Ecuador")
    assert "0 passes and 0 carries or dribbles" in masked
    assert "penalty" in full.lower() and "penalty" not in masked.lower()
    assert count_sentences(masked) == 1 and count_sentences(full) == 2
    for card in cards.values():
        assert not forbidden_terms_in(template_text(card, masked=True).replace(card.player, ""))


def test_vocabularies():
    assert set(MASKED_TAGS) == set(FULL_TAGS) - set(LABEL_TAGS)
    assert len(set(FULL_TAGS)) == len(FULL_TAGS)
    enum = response_json_schema("masked")["properties"]["items"]["items"]["properties"]["tags"]
    assert enum["items"]["enum"] == list(MASKED_TAGS)


def test_prompts():
    assert "corners" in system_prompt("masked") and "corners" not in system_prompt("full")
    assert '"header"' in system_prompt("full") and '"header"' not in system_prompt("masked")
    assert user_prompt(["{}", "{}"]) == "Goal cards (2):\n[\n{},\n{}\n]"


def _item(variant, description="Shaw scores early in the final.", tags=("opener",)):
    return DescriptionItem.model_validate(
        {"goal_id": "g", "description": description, "tags": list(tags)},
        context={"variant": variant, "max_sentences": 2},
    )


def test_item_validation():
    assert _item("full").description == "Shaw scores early in the final."
    assert _item("full", "Worth 0.35 xG. Then 2-1. ", ()).description == "Worth 0.35 xG. Then 2-1."
    _item("full", tags=("header",))
    bad = [
        ("full", "One. Two. Three.", ()),
        ("full", "   ", ()),
        ("full", "Fine.", ("made-up",)),
        ("full", "Fine.", ("opener", "opener")),
        ("full", "The keeper had no chance.", ()),
        ("masked", "Fine.", ("header",)),
        ("masked", "A bullet header.", ()),
        ("masked", "Scored from the Penalty spot.", ()),
    ]
    for variant, description, tags in bad:
        with pytest.raises(ValidationError):
            _item(variant, description, tags)


def test_term_finders():
    assert forbidden_terms_in("A Half-Volley after a free-kick") == ["half-volley", "free-kick"]
    assert forbidden_terms_in("headline heading") == []
    assert unsupported_terms_in("hit the post past the Keeper") == ["post", "keeper"]


def test_row_embedding_text_puts_names_only_in_full():
    common = {
        "goal_id": "g",
        "text": "Shaw scores.",
        "tags": ["opener"],
        "scorer": "Luke Shaw",
        "assister": "Kieran Trippier",
        "source": "llm",
        "prompt_version": "v1",
        "model": "m",
        "fallback_reason": None,
    }
    full = DescriptionRow(variant="full", **common)
    masked = DescriptionRow(variant="masked", **common)
    assert full.search_tags() == ["opener", "Luke Shaw", "Kieran Trippier"]
    assert full.embedding_text() == "Shaw scores. Tags: opener, Luke Shaw, Kieran Trippier."
    assert masked.embedding_text() == "Shaw scores. Tags: opener."
    bare = DescriptionRow(variant="template", **(common | {"tags": [], "assister": None}))
    assert bare.embedding_text() == "Shaw scores."


def test_describe_from_recorded_fixtures(gold, tmp_path):
    install_recorded_cache(tmp_path)
    cfg = gold.model_copy(
        update={
            "semantic": gold.semantic.model_copy(update={"description_model": recorded_model()})
        }
    )
    client = LLMClient(cfg.semantic, tmp_path, None)
    rows = describe_goals(cfg, load_cards(cfg), client)
    assert len(rows) == 21
    llm = [r for r in rows if r.variant in ("full", "masked")]
    assert all(r.source == "llm" and r.model == recorded_model() for r in llm)
    assert all(r.source == "template" and r.fallback_reason is None for r in rows[14:])
    assert client.usage().cached_items == {"full": 7, "masked": 7}


def test_describe_without_key_falls_back_per_goal(gold, tmp_path, caplog):
    client = LLMClient(gold.semantic, tmp_path, None)
    with caplog.at_level(logging.INFO, logger="xgalaxy.describe.generate"):
        rows = describe_goals(gold, load_cards(gold), client)
    fallbacks = [r for r in rows if r.variant != "template"]
    assert all(r.source == "template" for r in fallbacks)
    assert {r.fallback_reason for r in fallbacks} == {"llm error: no API key (GEMINI_API_KEY)"}
    assert sum("): template fallback:" in m for m in caplog.messages) == 14
    full = next(r for r in rows if r.variant == "full" and r.scorer == "Ismaïla Sarr")
    assert "penalty" in full.text.lower()


def test_describe_with_backend(gold, tmp_path):
    backend = EchoBackend()
    client = LLMClient(gold.semantic, tmp_path, backend)
    rows = describe_goals(gold, load_cards(gold), client)
    assert len(backend.calls) == 2  # 7 cards fit one request per variant
    shaw = next(r for r in rows if r.variant == "full" and r.scorer == "Luke Shaw")
    assert (shaw.text, shaw.tags, shaw.assister) == (
        "Luke Shaw scores.",
        ["opener"],
        "Kieran Trippier",
    )


def test_estimate_sources(gold, tmp_path):
    cards = load_cards(gold)
    heuristic = estimate(gold, cards, LLMClient(gold.semantic, tmp_path / "a", None))
    assert [e.token_source for e in heuristic] == ["heuristic", "heuristic"]
    assert all(e.requests == 1 and e.cached_goals == 0 for e in heuristic)
    assert heuristic[0].output_tokens == 7 * gold.semantic.estimate_output_tokens_per_card

    counted = estimate(gold, cards, LLMClient(gold.semantic, tmp_path / "b", EchoBackend()))
    assert [e.token_source for e in counted] == ["count_tokens", "count_tokens"]

    client = LLMClient(gold.semantic, tmp_path / "c", EchoBackend())
    describe_goals(gold, cards[:3], client)
    measured = estimate(gold, cards, client)
    assert [e.token_source for e in measured] == ["ledger", "ledger"]
    assert measured[0].cached_goals == 3
    # 100 input + 10 output tokens per request of 3 cards, scaled to 4 pending cards
    assert (measured[0].input_tokens, measured[0].output_tokens) == (134, 14)


def test_estimate_falls_back_when_count_fails(gold, tmp_path):
    from xgalaxy.llm.client import RetryableError

    class Failing(EchoBackend):
        def count_tokens(self, model, system, user):
            raise RetryableError("503")

    result = estimate(gold, load_cards(gold), LLMClient(gold.semantic, tmp_path, Failing()))
    assert [e.token_source for e in result] == ["heuristic", "heuristic"]

"""Finish view: the sentence about how each goal was struck, and its embedding run.

Texts are checked on fixture cards edited into known shapes; the run uses the
fake encoder from the semantic tests (no model download).
"""

from __future__ import annotations

import shutil
from pathlib import Path

import numpy as np
import pytest

from test_semantic import FakeEncoder
from xgalaxy.config import Config, load_config
from xgalaxy.describe.generate import load_cards
from xgalaxy.embed import finish, semantic
from xgalaxy.embed.base import EmbedOptions, embeddings_path, read_embeddings
from xgalaxy.transform.gold import build_gold
from xgalaxy.transform.schemas import CardChainStep, GoalCardContent

FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"


@pytest.fixture(scope="module")
def gold_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    data = tmp_path_factory.mktemp("data")
    build_gold(load_config(overrides={"paths.data_dir": str(data)}), FIXTURE)
    return data


@pytest.fixture
def cfg(gold_dir: Path, tmp_path: Path) -> Config:
    data = tmp_path / "data"
    shutil.copytree(gold_dir, data)
    return load_config(overrides={"paths.data_dir": str(data)})


@pytest.fixture
def encoder(monkeypatch) -> FakeEncoder:
    fake = FakeEncoder()
    monkeypatch.setattr(semantic, "make_encoder", lambda cfg: fake)
    return fake


def step(kind: str, player: str | None, start, end, **flags) -> CardChainStep:
    return CardChainStep(
        type=kind,
        player=player,
        pass_type=flags.get("pass_type"),
        pass_height=flags.get("pass_height"),
        cross=flags.get("cross", False),
        through_ball=flags.get("through_ball", False),
        cut_back=flags.get("cut_back", False),
        start=start,
        end=end,
    )


def card(cfg: Config, chain: list[CardChainStep], **fields) -> GoalCardContent:
    base = load_cards(cfg)[0]
    update = {
        "player": "Scorer",
        "technique": "Normal",
        "body_part": "Right Foot",
        "shot_type": "Open Play",
        "chain": chain,
        **fields,
    }
    return base.model_copy(update=update)


SHOT = step("Shot", "Scorer", (108.0, 40.0), (120.0, 38.0))


def test_overhead_kick_from_a_cross(cfg):
    cross = step("Pass", "Winger", (100.0, 75.0), (108.0, 40.0), pass_height="High", cross=True)
    c = card(
        cfg,
        [cross, SHOT],
        technique="Overhead Kick",
        body_part="Left Foot",
    )
    text = finish.finish_text(cfg, c, end_y=37.0, end_z=2.2)
    assert text == (
        "Overhead kick with the left foot, an acrobatic bicycle kick, from a high cross,"
        " first time, from about 10 metres, central, high into the left side of the goal."
    )


def test_no_names_or_match_context(cfg):
    for c in load_cards(cfg):
        text = finish.finish_text(cfg, c, end_y=40.0, end_z=0.5)
        for name in (c.player, c.team, c.opponent, c.competition, c.season):
            assert name not in text
        assert str(c.minute) + "'" not in text


def test_set_pieces_skip_the_delivery(cfg):
    pen = card(cfg, [step("Shot", "Scorer", (108.0, 40.0), (120.0, 42.0))], shot_type="Penalty")
    assert finish.finish_text(cfg, pen, 43.0, 0.3) == (
        "Penalty kick with the right foot, from about 10 metres, central,"
        " low into the right side of the goal."
    )
    fk_shot = step("Shot", "Scorer", (90.0, 30.0), (120.0, 37.0))
    fk = card(cfg, [fk_shot], shot_type="Free Kick", technique="Lob")
    assert finish.finish_text(cfg, fk, 40.0, 1.2).startswith(
        "Direct free kick, chip with the right foot, lobbed over the goalkeeper,"
        " from about 30 metres"
    )


def test_headers_and_deliveries(cfg):
    cut_back = step("Pass", "Mate", (110.0, 10.0), (114.0, 40.0), pass_height="High", cut_back=True)
    header = card(
        cfg,
        [cut_back, SHOT],
        body_part="Head",
    )
    text = finish.finish_text(cfg, header, 40.0, 1.0)
    assert text.startswith("Header, from a cut-back, first time")
    diving = card(cfg, [SHOT], body_part="Head", technique="Diving Header")
    text = finish.finish_text(cfg, diving, 40.0, 1.0)
    assert text.startswith("Diving header, from no pass before it")
    through = card(
        cfg, [step("Pass", "Mate", (80.0, 40.0), (108.0, 40.0), through_ball=True), SHOT]
    )
    assert "from a through ball" in finish.finish_text(cfg, through, 40.0, 1.0)
    ground_pass = step("Pass", "Mate", (80.0, 40.0), (108.0, 40.0), pass_height="Ground Pass")
    ground = card(cfg, [ground_pass, SHOT])
    assert "from a ground pass" in finish.finish_text(cfg, ground, 40.0, 1.0)
    # A team-mate touched it after the last pass: the scorer picked up a loose ball.
    loose = card(
        cfg,
        [
            step("Pass", "Mate", (80.0, 40.0), (100.0, 40.0)),
            step("Carry", "Mate", (100.0, 40.0), (104.0, 40.0)),
            SHOT,
        ],
    )
    assert "from a loose ball" in finish.finish_text(cfg, loose, 40.0, 1.0)


def test_the_scorers_own_touches(cfg):
    run = card(
        cfg,
        [
            step("Pass", "Mate", (40.0, 40.0), (50.0, 40.0), pass_height="Ground Pass"),
            step("Carry", "Scorer", (50.0, 40.0), (80.0, 40.0)),
            step("Dribble", "Scorer", (80.0, 40.0), (80.0, 40.0)),
            step("Carry", "Scorer", (80.0, 40.0), (100.0, 40.0)),
            step("Shot", "Scorer", (100.0, 40.0), (120.0, 40.0)),
        ],
    )
    text = finish.finish_text(cfg, run, 40.0, 1.0)
    assert "after dribbling past a defender and after a long run with the ball" in text
    assert "mid-height through the middle of the goal" in text
    touch = card(
        cfg,
        [
            step("Pass", "Mate", (90.0, 40.0), (106.0, 40.0)),
            step("Carry", "Scorer", (106.0, 40.0), (108.0, 40.0)),
            SHOT,
        ],
    )
    assert "after a touch to control it" in finish.finish_text(cfg, touch, 40.0, 1.0)


def test_angles(cfg):
    tight = card(cfg, [step("Shot", "Scorer", (116.0, 30.0), (120.0, 37.0))])
    assert "from a tight angle on the left" in finish.finish_text(cfg, tight, 37.0, 0.1)
    right = card(cfg, [step("Shot", "Scorer", (100.0, 55.0), (120.0, 43.0))])
    assert "from the right" in finish.finish_text(cfg, right, 43.0, 0.1)
    assert "into the left of the goal" in finish._placement(cfg.finish, 36.5, None)


def test_centre_removes_the_shared_direction():
    rng = np.random.default_rng(0)
    shared = np.ones(16) * 5
    vectors = shared + rng.normal(size=(50, 16))
    out = finish.centre(vectors)
    assert np.allclose(np.linalg.norm(out, axis=1), 1.0)
    assert abs(out.mean(axis=0)).max() < 0.2
    single = finish.centre(np.array([[3.0, 4.0]]))
    assert np.allclose(single, [[0.6, 0.8]])


def test_run_writes_unit_vectors_and_caches(cfg, encoder):
    finish.run(cfg, EmbedOptions())
    ids, vectors = read_embeddings(cfg, finish.VIEW)
    assert len(ids) == len(load_cards(cfg)) == 7
    assert np.allclose(np.linalg.norm(vectors, axis=1), 1.0, atol=1e-3)
    assert encoder.calls == 1
    finish.run(cfg, EmbedOptions())
    assert encoder.calls == 1  # unchanged inputs: cached
    finish.run(cfg, EmbedOptions(force=True))
    assert encoder.calls == 2


def test_settings_change_and_dry_run(cfg, encoder, tmp_path):
    finish.run(cfg, EmbedOptions(dry_run=True))
    assert not embeddings_path(cfg, finish.VIEW).exists()
    assert encoder.calls == 0
    finish.run(cfg, EmbedOptions(limit=3))
    assert len(read_embeddings(cfg, finish.VIEW)[0]) == 3
    finish.run(cfg, EmbedOptions(limit=3))
    assert encoder.calls == 1
    overrides = {"paths.data_dir": str(cfg.paths.data_dir), "finish.centre": "false"}
    uncentred = load_config(overrides=overrides)
    finish.run(uncentred, EmbedOptions(limit=3))
    assert encoder.calls == 2

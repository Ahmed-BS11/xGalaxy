"""Semantic view runner on the fixture: descriptions, three embedded variants, cost report.

The encoder is a deterministic fake (no model download); the LLM is either absent
(no key), the recorded fixture cache, or an in-memory fake backend.
"""

from __future__ import annotations

import hashlib
import shutil
from pathlib import Path

import numpy as np
import polars as pl
import pytest

from conftest import EchoBackend
from xgalaxy.config import Config, load_config
from xgalaxy.describe import record
from xgalaxy.describe.generate import descriptions_path, read_descriptions
from xgalaxy.embed import semantic
from xgalaxy.embed.base import EmbedOptions, embeddings_path, read_embeddings
from xgalaxy.llm.client import MissingApiKeyError
from xgalaxy.llm.costs import REPORT_NAME, render_report
from xgalaxy.transform.gold import build_gold

FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"
FIXTURE_LLM = Path(__file__).parent / "fixtures" / "llm"


class FakeEncoder:
    """Hash-seeded vectors: same text, same vector; counts calls."""

    def __init__(self) -> None:
        self.calls = 0

    def encode(self, texts, batch_size):
        self.calls += 1
        rows = []
        for text in texts:
            seed = int.from_bytes(hashlib.sha256(text.encode()).digest()[:4], "little")
            rows.append(np.random.default_rng(seed).normal(size=8))
        return np.array(rows)


@pytest.fixture(scope="module")
def gold_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    data = tmp_path_factory.mktemp("data")
    build_gold(load_config(overrides={"paths.data_dir": str(data)}), FIXTURE)
    return data


@pytest.fixture
def cfg(gold_dir: Path, tmp_path: Path) -> Config:
    data = tmp_path / "data"
    shutil.copytree(gold_dir, data)
    return load_config(
        overrides={
            "paths.data_dir": str(data),
            "paths.reports_dir": str(tmp_path / "reports"),
            "semantic.cache_dir": str(tmp_path / "cache"),
        }
    )


@pytest.fixture
def encoder(monkeypatch) -> FakeEncoder:
    fake = FakeEncoder()
    monkeypatch.setattr(semantic, "make_encoder", lambda cfg: fake)
    return fake


def use_backend(monkeypatch, backend) -> None:
    monkeypatch.setattr(semantic, "gemini_backend", lambda: backend)


def report(cfg: Config) -> str:
    return (cfg.resolve(cfg.paths.reports_dir) / REPORT_NAME).read_text()


def test_run_without_key_covers_every_goal(cfg, encoder):
    semantic.run(cfg, EmbedOptions())
    rows = read_descriptions(cfg)
    assert len(rows) == 21
    assert all(r.source == "template" for r in rows)
    for variant in ("full", "masked", "template"):
        ids, vectors = read_embeddings(cfg, f"semantic_{variant}")
        assert len(ids) == 7
        np.testing.assert_allclose(np.linalg.norm(vectors, axis=1), 1.0, atol=1e-5)
    versions = pl.read_parquet(embeddings_path(cfg, "semantic_full"))["version"].unique()
    assert versions.to_list() == [cfg.semantic.version]
    text = report(cfg)
    assert "| full | 0 | 0 | 7 | 0 | 0 | 0 | $0.0000 |" in text


def test_rerun_is_idempotent_and_force_rebuilds(cfg, encoder):
    semantic.run(cfg, EmbedOptions())
    assert encoder.calls == 3
    semantic.run(cfg, EmbedOptions())
    assert encoder.calls == 3
    semantic.run(cfg, EmbedOptions(force=True))
    assert encoder.calls == 6


def test_llm_answers_replace_fallbacks_on_rerun(cfg, encoder, monkeypatch):
    semantic.run(cfg, EmbedOptions())
    before = read_embeddings(cfg, "semantic_full")[1]
    use_backend(monkeypatch, EchoBackend())
    semantic.run(cfg, EmbedOptions())
    rows = read_descriptions(cfg)
    assert {r.source for r in rows if r.variant == "full"} == {"llm"}
    after = read_embeddings(cfg, "semantic_full")[1]
    assert not np.allclose(before, after)
    assert encoder.calls == 5  # full and masked changed; template did not
    assert "| full | 1 | 7 |" in report(cfg)


def test_run_with_recorded_fixture_cache(cfg, encoder):
    (model,) = [p.name for p in FIXTURE_LLM.iterdir() if p.is_dir()]
    shutil.copytree(FIXTURE_LLM / model, cfg.resolve(cfg.semantic.cache_dir) / model)
    sem = cfg.semantic.model_copy(update={"description_model": model})
    cfg = cfg.model_copy(update={"semantic": sem})
    semantic.run(cfg, EmbedOptions())
    rows = read_descriptions(cfg)
    assert sum(r.source == "llm" for r in rows) == 14
    assert "| full | 7 | 0 | 0 | 0 |" in report(cfg)


def test_limit(cfg, encoder):
    semantic.run(cfg, EmbedOptions(limit=3))
    assert len(read_embeddings(cfg, "semantic_masked")[0]) == 3
    assert len(read_descriptions(cfg)) == 9


def test_dry_run_estimates_only(cfg, encoder, monkeypatch):
    backend = EchoBackend()
    use_backend(monkeypatch, backend)
    semantic.run(cfg, EmbedOptions(dry_run=True))
    assert backend.calls == []  # count_tokens only
    assert encoder.calls == 0
    assert not descriptions_path(cfg).exists()
    text = report(cfg)
    assert "## Dry-run estimate" in text and "count_tokens" in text


def test_dry_run_warns_above_approval(cfg, encoder, caplog):
    sem = cfg.semantic.model_copy(update={"cost_approval_usd": 0.0})
    semantic.run(cfg.model_copy(update={"semantic": sem}), EmbedOptions(dry_run=True))
    assert any("approval needed" in r.message and r.levelname == "WARNING" for r in caplog.records)


def test_make_client_without_key(cfg):
    assert semantic.make_client(cfg).backend is None


def test_report_is_deterministic(cfg, encoder, monkeypatch):
    use_backend(monkeypatch, EchoBackend())
    semantic.run(cfg, EmbedOptions())
    first = report(cfg)
    client = semantic.make_client(cfg)
    assert render_report(cfg, client.ledger(), None, None) in first
    semantic.run(cfg, EmbedOptions())
    assert report(cfg).split("## Last run")[0] == first.split("## Last run")[0]


def test_record_fixtures(tmp_path, monkeypatch):
    monkeypatch.setattr(record, "gemini_backend", lambda: EchoBackend())
    out = record.record_fixtures(tmp_path / "llm")
    assert len(list(out.glob("*/*/*.json"))) == 14
    assert (out / "v1" / "requests.jsonl").is_file() or any(out.glob("*/requests.jsonl"))


def test_record_fixtures_refuses_fallbacks(tmp_path, monkeypatch):
    def no_key():
        raise MissingApiKeyError("no key")

    monkeypatch.setattr(record, "gemini_backend", no_key)
    with pytest.raises(MissingApiKeyError):
        record.record_fixtures(tmp_path / "llm")

    class Broken(EchoBackend):
        def generate(self, *args):
            raise MissingApiKeyError("gone")

    monkeypatch.setattr(record, "gemini_backend", lambda: Broken())
    with pytest.raises(RuntimeError, match="fell back"):
        record.record_fixtures(tmp_path / "llm")

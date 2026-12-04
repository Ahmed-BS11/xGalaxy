"""Semantic view: how a pundit would describe each goal, embedded with jina-v2-base.

`run` describes every gold goal in three variants (see `xgalaxy.describe`) and
embeds each into `gold/embeddings/semantic_{full,masked,template}.parquet`:
full powers search, masked feeds fusion, template is the no-LLM ablation row.
The browser embeds queries with an ONNX build of the same model, so the Python
side must use exactly `semantic.embedding_model` (a parity test guards that).

Reruns are cheap: LLM answers come from the cache, and a variant is re-embedded
only when its texts, the model or `semantic.version` changed (or with --force).
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

import numpy as np

from xgalaxy.config import Config
from xgalaxy.describe.cards import VARIANTS
from xgalaxy.describe.generate import (
    describe_goals,
    estimate,
    load_cards,
    write_descriptions,
)
from xgalaxy.describe.schema import DescriptionRow
from xgalaxy.embed.base import (
    EMBEDDINGS_DIR,
    EmbedOptions,
    embeddings_path,
    l2_normalize,
    write_embeddings,
)
from xgalaxy.llm.client import API_KEY_ENV, LLMClient, MissingApiKeyError, gemini_backend
from xgalaxy.llm.costs import RunSummary, write_report
from xgalaxy.transform import io

logger = logging.getLogger(__name__)

MANIFEST_NAME = "semantic_inputs.json"


class Encoder(Protocol):
    """Texts in, one row per text out (not necessarily normalized)."""

    def encode(self, texts: Sequence[str], batch_size: int) -> np.ndarray: ...


class SentenceTransformerEncoder:
    """jina-embeddings-v2 through sentence-transformers (mean pooling), loaded on first use."""

    def __init__(self, model_name: str) -> None:
        self.model_name = model_name
        self._model: object | None = None

    def encode(self, texts: Sequence[str], batch_size: int) -> np.ndarray:  # pragma: no cover
        from sentence_transformers import SentenceTransformer

        if self._model is None:
            # jina-v2 ships its BERT variant (ALiBi attention) as remote code.
            self._model = SentenceTransformer(self.model_name, trust_remote_code=True)
        model: SentenceTransformer = self._model  # type: ignore[assignment]
        vectors = model.encode(
            list(texts), batch_size=batch_size, normalize_embeddings=True, show_progress_bar=False
        )
        return np.asarray(vectors, dtype=np.float32)


def make_encoder(cfg: Config) -> Encoder:
    """The production encoder; tests replace this function with a fake."""
    return SentenceTransformerEncoder(cfg.semantic.embedding_model)


def make_client(cfg: Config) -> LLMClient:
    """LLM client; without an API key it still serves cached answers."""
    try:
        backend = gemini_backend()
    except MissingApiKeyError as exc:
        logger.warning("%s Cached answers are used; other goals get the template.", exc)
        backend = None
    return LLMClient(cfg.semantic, cfg.resolve(cfg.semantic.cache_dir), backend)


def view_name(variant: str) -> str:
    return f"semantic_{variant}"


def _manifest_path(cfg: Config) -> Path:
    return io.layer_dir(cfg, "gold") / EMBEDDINGS_DIR / MANIFEST_NAME


def _input_hash(cfg: Config, ids: Sequence[str], texts: Sequence[str]) -> str:
    digest = hashlib.sha256()
    for part in (cfg.semantic.embedding_model, cfg.semantic.version, *ids, *texts):
        digest.update(part.encode("utf-8"))
        digest.update(b"\0")
    return digest.hexdigest()


def embed_variants(
    cfg: Config, rows: Sequence[DescriptionRow], encoder: Encoder, force: bool
) -> dict[str, bool]:
    """Embed each variant whose inputs changed; returns variant -> re-embedded."""
    manifest_path = _manifest_path(cfg)
    manifest: dict[str, str] = (
        json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.is_file() else {}
    )
    done: dict[str, bool] = {}
    for variant in VARIANTS:
        selected = [r for r in rows if r.variant == variant]
        ids = [r.goal_id for r in selected]
        texts = [r.embedding_text() for r in selected]
        key = _input_hash(cfg, ids, texts)
        path = embeddings_path(cfg, view_name(variant))
        if not force and path.is_file() and manifest.get(variant) == key:
            logger.info("%s: unchanged, skipping (%s goals)", view_name(variant), len(ids))
            done[variant] = False
            continue
        vectors = (
            encoder.encode(texts, cfg.semantic.embed_batch_size) if texts else np.zeros((0, 1))
        )
        write_embeddings(
            cfg,
            view_name(variant),
            ids,
            l2_normalize(vectors.astype(np.float64)),
            cfg.semantic.version,
        )
        manifest[variant] = key
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        manifest_path.write_text(
            json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )
        done[variant] = True
    return done


def run(cfg: Config, opts: EmbedOptions) -> None:
    """`xgalaxy embed --view semantic [--limit N] [--dry-run] [--force]`."""
    from xgalaxy.llm.client import load_api_key

    logger.info("%s %s", API_KEY_ENV, "found" if load_api_key() else "not set: template fallback")
    cards = load_cards(cfg, opts.limit)
    logger.info("semantic view: %s goal cards", len(cards))
    client = make_client(cfg)
    if opts.dry_run:
        est = estimate(cfg, cards, client)
        total = sum(e.cost_usd for e in est)
        for e in est:
            logger.info(
                "estimate %s: %s requests, %s input + %s output tokens, $%.4f (%s)",
                e.variant,
                e.requests,
                e.input_tokens,
                e.output_tokens,
                e.cost_usd,
                e.token_source,
            )
        level = logging.WARNING if total > cfg.semantic.cost_approval_usd else logging.INFO
        logger.log(
            level,
            "estimated LLM cost $%.4f (approval needed above $%.2f)",
            total,
            cfg.semantic.cost_approval_usd,
        )
        write_report(cfg, client.ledger(), estimate=est)
        return
    rows = describe_goals(cfg, cards, client)
    write_descriptions(cfg, rows)
    usage = client.usage()
    write_report(
        cfg,
        client.ledger(),
        RunSummary(
            usage=usage,
            llm_rows={
                v: sum(1 for r in rows if r.variant == v and r.source == "llm") for v in VARIANTS
            },
            template_rows={
                v: sum(1 for r in rows if r.variant == v and r.source == "template")
                for v in VARIANTS
            },
        ),
    )
    embed_variants(cfg, rows, make_encoder(cfg), opts.force)

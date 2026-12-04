"""Re-record the LLM fixtures for the test goals: `uv run python -m xgalaxy.describe.record`.

Builds gold from `tests/fixtures/statsbomb/` in a temporary folder, asks the
configured model for the full and masked descriptions of every fixture goal
(needs the API key; a handful of requests), and copies the resulting cache
entries and request ledger to `tests/fixtures/llm/`. Tests install that tree as
the response cache, so they exercise real answers without the network.
"""

from __future__ import annotations

import logging
import shutil
import tempfile
from pathlib import Path

from xgalaxy.config import REPO_ROOT, Config, load_config
from xgalaxy.describe.generate import describe_goals, load_cards
from xgalaxy.llm.client import LLMClient, gemini_backend
from xgalaxy.transform.gold import build_gold

logger = logging.getLogger(__name__)

FIXTURE_SOURCE = REPO_ROOT / "tests" / "fixtures" / "statsbomb"
FIXTURE_LLM = REPO_ROOT / "tests" / "fixtures" / "llm"


def record_fixtures(out_dir: Path = FIXTURE_LLM) -> Path:
    """Record answers for the fixture goals into `out_dir`; returns the model folder."""
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        cfg: Config = load_config(overrides={"paths.data_dir": str(work / "data")})
        build_gold(cfg, FIXTURE_SOURCE)
        cache = work / "cache"
        client = LLMClient(cfg.semantic, cache, gemini_backend())
        rows = describe_goals(cfg, load_cards(cfg), client)
        fallbacks = [r for r in rows if r.variant != "template" and r.source == "template"]
        if fallbacks:
            raise RuntimeError(f"{len(fallbacks)} fixture answers fell back; not recording")
        if out_dir.exists():
            shutil.rmtree(out_dir / cfg.semantic.description_model, ignore_errors=True)
        shutil.copytree(cache, out_dir, dirs_exist_ok=True)
    recorded = out_dir / cfg.semantic.description_model
    logger.info("recorded %s answers into %s", len(rows) * 2 // 3, recorded)
    return recorded


if __name__ == "__main__":  # pragma: no cover
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    record_fixtures()

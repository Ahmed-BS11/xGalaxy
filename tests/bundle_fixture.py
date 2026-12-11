"""Build the web bundle from the 3-match StatsBomb fixture with the real pipeline.

Gold comes from `tests/fixtures/statsbomb/`; the embedding views and the goal
descriptions are synthetic (seeded random unit vectors, template-like text),
because their builders are separate stages. `project` and `export` then run
unchanged, with small-data overrides (see FIXTURE_OVERRIDES).

Regenerate the committed bundle in tests/fixtures/bundle/ with:

    uv run python tests/bundle_fixture.py
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

import numpy as np
import polars as pl

from xgalaxy.config import Config, load_config
from xgalaxy.embed.base import l2_normalize, write_embeddings
from xgalaxy.export.bundle import export_bundle
from xgalaxy.project.run import build_project
from xgalaxy.transform import io
from xgalaxy.transform.gold import build_gold
from xgalaxy.transform.schemas import Goal, GoalCard, GoalCardContent

TESTS = Path(__file__).parent
STATSBOMB = TESTS / "fixtures" / "statsbomb"
COMMITTED_BUNDLE = TESTS / "fixtures" / "bundle"

# 7 goals cannot form clusters of 25: allow pairs, and use small shards so the
# fixture has several of them.
FIXTURE_OVERRIDES = {
    "clustering.min_cluster_size": "2",
    "clustering.min_samples": "2",
    # The committed bundle must not depend on an API key or a model's answer.
    "clustering.naming_provider": "template",
    "export.goal_shard_size": "3",
}
SYNTHETIC_DIMS = {
    "geometry": 32,
    "finish": 768,
    "semantic_full": 768,
    "semantic_masked": 768,
    "semantic_template": 768,
}
# A real goal of the fixture (Luke Shaw, Euro 2020 final) with a placeholder video id,
# clipped to [30, 42) s so the site's trimmed hover preview is exercised.
FIXTURE_HIGHLIGHT = "6605af47-8d44-4f52-9b8d-65598a9c0ef1,fixture-video-id,30,42\n"


def fixture_config(root: Path, **extra: str) -> Config:
    overrides = {
        "paths.data_dir": str(root / "data"),
        "paths.web_data_dir": str(root / "bundle"),
        "paths.highlights_csv": str(root / "highlights.csv"),
        **FIXTURE_OVERRIDES,
        **extra,
    }
    return load_config(overrides=overrides)


def build_fixture_gold(cfg: Config) -> list[str]:
    build_gold(cfg, STATSBOMB)
    goals = io.read_table(io.layer_dir(cfg, "gold") / "goals.parquet", Goal)
    return sorted(goals["goal_id"].to_list())


# Views added after the first fixture keep a seed of their own, so adding one
# leaves the synthetic vectors (and the committed neighbours) of the others as they were.
ADDED_VIEW_SEEDS = {"finish": 1004}


def write_synthetic_views(cfg: Config, goal_ids: list[str], views: dict[str, int]) -> None:
    original = sorted(v for v in views if v not in ADDED_VIEW_SEEDS)
    for view, dim in sorted(views.items()):
        seed = ADDED_VIEW_SEEDS.get(view, 1000 + original.index(view) if view in original else 0)
        rng = np.random.default_rng(seed)
        vectors = l2_normalize(rng.normal(size=(len(goal_ids), dim)))
        write_embeddings(cfg, view, goal_ids, vectors, "fixture")


def write_synthetic_descriptions(cfg: Config) -> None:
    """Rows shaped like gold/goal_descriptions.parquet, one per goal and variant."""
    gold = io.layer_dir(cfg, "gold")
    cards = io.read_table(gold / "goal_cards.parquet", GoalCard)
    rows = []
    for card_json in sorted(cards["card_json"].to_list()):
        card = GoalCardContent.model_validate_json(card_json)
        passers = [s.player for s in card.chain[:-1] if s.type == "Pass"]
        assister = passers[-1] if passers and passers[-1] != card.player else None
        text = (
            f"{card.player} scores for {card.team} against {card.opponent} "
            f"in minute {card.minute} (fixture description)."
        )
        for variant in ("full", "masked", "template"):
            rows.append(
                {
                    "goal_id": card.goal_id,
                    "variant": variant,
                    "text": text,
                    "tags": ["fixture"],
                    "scorer": card.player,
                    "assister": assister,
                    "source": "template",
                    "prompt_version": None,
                    "model": None,
                    "fallback_reason": None,
                }
            )
    pl.DataFrame(
        rows,
        schema={
            "goal_id": pl.String,
            "variant": pl.String,
            "text": pl.String,
            "tags": pl.List(pl.String),
            "scorer": pl.String,
            "assister": pl.String,
            "source": pl.String,
            "prompt_version": pl.String,
            "model": pl.String,
            "fallback_reason": pl.String,
        },
    ).write_parquet(gold / "goal_descriptions.parquet")


def prepare_fixture_data(root: Path, **extra: str) -> Config:
    """Gold + synthetic views + descriptions + one highlight under `root`."""
    cfg = fixture_config(root, **extra)
    goal_ids = build_fixture_gold(cfg)
    write_synthetic_views(cfg, goal_ids, SYNTHETIC_DIMS)
    write_synthetic_descriptions(cfg)
    (root / "highlights.csv").write_text("goal_id,youtube_id,start_s,end_s\n" + FIXTURE_HIGHLIGHT)
    return cfg


def build_fixture_bundle(root: Path, out_dir: Path | None = None) -> Path:
    cfg = prepare_fixture_data(root)
    build_project(cfg)
    return export_bundle(cfg, out_dir).out_dir


def main() -> None:
    import shutil

    COMMITTED_BUNDLE.mkdir(parents=True, exist_ok=True)
    readme = (COMMITTED_BUNDLE / "README.md").read_bytes()
    with tempfile.TemporaryDirectory() as tmp:
        out = build_fixture_bundle(Path(tmp))
        shutil.rmtree(COMMITTED_BUNDLE)
        shutil.copytree(out, COMMITTED_BUNDLE)
    (COMMITTED_BUNDLE / "README.md").write_bytes(readme)
    sys.stdout.write(f"wrote {COMMITTED_BUNDLE}\n")


if __name__ == "__main__":
    main()

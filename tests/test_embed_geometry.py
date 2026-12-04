"""Geometry view end to end on gold built from the 3-match fixture (offline)."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import polars as pl
import pytest
from typer.testing import CliRunner

from xgalaxy.cli import app
from xgalaxy.config import Config, load_config
from xgalaxy.embed.base import EmbedOptions, View, embeddings_path, read_embeddings
from xgalaxy.embed.geometry import GeometryView, combine_blocks, load_inputs, run, standardize
from xgalaxy.features.geometry import (
    CHAIN_COLUMNS,
    FREEZE_COLUMNS,
    GOAL_COLUMNS,
    LABEL_COLUMNS,
)
from xgalaxy.transform.gold import build_gold

FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"
FIXTURE_GOALS = 7


@pytest.fixture(scope="module")
def gold_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    data = tmp_path_factory.mktemp("geometry")
    build_gold(load_config(overrides={"paths.data_dir": str(data)}), FIXTURE)
    return data


def _cfg(data: Path, tmp_path: Path) -> Config:
    """A config reading the shared gold tables but writing embeddings to tmp_path."""
    out = tmp_path / "data"
    (out / "gold").mkdir(parents=True)
    for table in (data / "gold").glob("*.parquet"):
        (out / "gold" / table.name).symlink_to(table)
    return load_config(overrides={"paths.data_dir": str(out)})


def test_view_covers_every_fixture_goal_with_unit_vectors(gold_dir: Path, tmp_path: Path) -> None:
    cfg = _cfg(gold_dir, tmp_path)
    run(cfg, EmbedOptions())
    goals, _, _ = load_inputs(cfg)
    ids, vectors = read_embeddings(cfg, "geometry")
    assert len(ids) == goals.height == FIXTURE_GOALS
    assert set(ids) == set(goals["goal_id"])
    assert vectors.shape == (FIXTURE_GOALS, cfg.geometry.pca_dims)
    assert np.isfinite(vectors).all()
    np.testing.assert_allclose(np.linalg.norm(vectors, axis=1), 1.0, atol=1e-5)
    stored = pl.read_parquet(embeddings_path(cfg, "geometry"))
    assert set(stored["version"]) == {cfg.geometry.version}


def test_view_is_deterministic(gold_dir: Path, tmp_path: Path) -> None:
    cfg = _cfg(gold_dir, tmp_path)
    run(cfg, EmbedOptions())
    first = embeddings_path(cfg, "geometry").read_bytes()
    run(cfg, EmbedOptions(force=True))
    assert embeddings_path(cfg, "geometry").read_bytes() == first


def test_skip_limit_force_and_dry_run(gold_dir: Path, tmp_path: Path) -> None:
    cfg = _cfg(gold_dir, tmp_path)
    path = embeddings_path(cfg, "geometry")
    run(cfg, EmbedOptions(dry_run=True))
    assert not path.exists()
    run(cfg, EmbedOptions(limit=3))
    assert len(read_embeddings(cfg, "geometry")[0]) == 3
    mtime = path.stat().st_mtime_ns
    run(cfg, EmbedOptions(limit=3))  # same goals, same version: skipped
    assert path.stat().st_mtime_ns == mtime
    run(cfg, EmbedOptions())  # a different goal set is rebuilt
    assert len(read_embeddings(cfg, "geometry")[0]) == FIXTURE_GOALS
    bumped = cfg.model_copy(
        update={"geometry": cfg.geometry.model_copy(update={"version": "g-test"})}
    )
    run(bumped, EmbedOptions())  # a new version is rebuilt
    assert set(pl.read_parquet(path)["version"]) == {"g-test"}


def test_cli_embeds_the_geometry_view(gold_dir: Path, tmp_path: Path) -> None:
    cfg = _cfg(gold_dir, tmp_path)
    result = CliRunner().invoke(
        app, ["embed", "--view", "geometry", "--set", f"paths.data_dir={cfg.paths.data_dir}"]
    )
    assert result.exit_code == 0, result.output
    assert len(read_embeddings(cfg, "geometry")[0]) == FIXTURE_GOALS


def test_geometry_view_implements_the_protocol(gold_dir: Path, tmp_path: Path) -> None:
    cfg = _cfg(gold_dir, tmp_path)
    goals, chain, freeze = load_inputs(cfg)
    view = GeometryView(cfg, chain, freeze)
    assert isinstance(view, View)
    view.fit(goals)
    ids = goals["goal_id"].to_list()
    vectors = view.embed(ids[::-1])
    assert vectors is not None
    np.testing.assert_array_equal(vectors[0], view.embed(ids[-1:])[0])  # type: ignore[index]
    with pytest.raises(KeyError):
        view.embed(["not-a-goal"])


# ---------------------------------------------------------------- leakage


def test_no_label_column_feeds_the_geometry_view(gold_dir: Path, tmp_path: Path) -> None:
    """Eval labels cannot reach the view: not as inputs, and changing them changes nothing."""
    read_columns = set(GOAL_COLUMNS) | set(CHAIN_COLUMNS) | set(FREEZE_COLUMNS)
    derived = {"is_penalty", "set_piece_origin", "pass_type", "pass_height"}
    assert not read_columns & (LABEL_COLUMNS | derived)

    cfg = _cfg(gold_dir, tmp_path)
    goals, chain, freeze = load_inputs(cfg)
    view = GeometryView(cfg, chain, freeze)
    view.fit(goals)
    ids = goals["goal_id"].to_list()
    baseline = view.embed(ids)

    rng = np.random.default_rng(0)
    scrambled = goals.with_columns(
        pl.Series(col, rng.permutation(goals[col].to_numpy())) for col in sorted(LABEL_COLUMNS)
    ).with_columns(pl.lit("tampered").alias("technique"))
    tampered_chain = chain.with_columns(pl.lit("Corner").alias("pass_type"))
    view = GeometryView(cfg, tampered_chain, freeze)
    view.fit(scrambled)
    np.testing.assert_array_equal(view.embed(ids), baseline)  # type: ignore[arg-type]

    # Dropping the label columns entirely must also work.
    view = GeometryView(cfg, chain.drop("pass_type", "pass_height"), freeze)
    view.fit(goals.drop(*LABEL_COLUMNS, "is_penalty", "set_piece_origin"))
    np.testing.assert_array_equal(view.embed(ids), baseline)  # type: ignore[arg-type]


# ---------------------------------------------------------------- combine


def test_standardize_keeps_constant_columns_finite() -> None:
    out = standardize(np.array([[1.0, 5.0], [3.0, 5.0]]))
    np.testing.assert_array_equal(out, [[-1.0, 0.0], [1.0, 0.0]])


def test_block_weights_set_each_blocks_variance_share() -> None:
    rng = np.random.default_rng(1)
    path, scalars = rng.normal(size=(200, 64)), rng.normal(size=(200, 8))
    # With pca_dims >= total width PCA is a rotation: total variance is preserved,
    # so before normalization the path block's share equals its weight.
    for w in (0.5, 0.8):
        p = standardize(path) * np.sqrt(w / 64)
        s = standardize(scalars) * np.sqrt((1 - w) / 8)
        assert p.var(axis=0).sum() / (p.var(axis=0).sum() + s.var(axis=0).sum()) == (
            pytest.approx(w)
        )
    out = combine_blocks(path, scalars, 0.5, 0.5, pca_dims=16, seed=0)
    assert out.shape == (200, 16)
    np.testing.assert_allclose(np.linalg.norm(out, axis=1), 1.0)


def test_combine_pads_small_inputs_and_handles_empty() -> None:
    rng = np.random.default_rng(2)
    out = combine_blocks(rng.normal(size=(3, 4)), rng.normal(size=(3, 2)), 0.5, 0.5, 8, seed=0)
    assert out.shape == (3, 8) and (out[:, 3:] == 0).all()
    assert combine_blocks(np.zeros((0, 4)), np.zeros((0, 2)), 0.5, 0.5, 8, seed=0).shape == (0, 8)

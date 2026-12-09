"""End-to-end project + export on the 3-match fixture (synthetic views, see bundle_fixture)."""

import hashlib
import json
import shutil

import numpy as np
import pytest
from typer.testing import CliRunner

from bundle_fixture import (
    FIXTURE_OVERRIDES,
    build_fixture_bundle,
    fixture_config,
    prepare_fixture_data,
    write_synthetic_views,
)
from xgalaxy.cli import app
from xgalaxy.export import contract as c
from xgalaxy.export.bundle import (
    BundleTooLargeError,
    HighlightRow,
    export_bundle,
    read_highlights,
)
from xgalaxy.project.run import build_project, output_paths
from xgalaxy.project.schemas import StarRow
from xgalaxy.transform import io

runner = CliRunner()


def _hashes(folder):
    return {
        str(p.relative_to(folder)): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(folder.rglob("*"))
        if p.is_file()
    }


@pytest.fixture(scope="module")
def template(tmp_path_factory):
    """Fixture gold + synthetic inputs, built once and copied per test (gold takes ~1 s)."""
    root = tmp_path_factory.mktemp("template")
    prepare_fixture_data(root)
    return root


@pytest.fixture
def prepared(template, tmp_path):
    def make(**extra):
        shutil.copytree(template / "data", tmp_path / "data")
        shutil.copy(template / "highlights.csv", tmp_path / "highlights.csv")
        return fixture_config(tmp_path, **extra)

    return make


@pytest.fixture(scope="module")
def bundle(tmp_path_factory):
    root = tmp_path_factory.mktemp("fixture")
    return build_fixture_bundle(root)


def test_two_runs_with_the_same_seed_give_identical_files(bundle, tmp_path):
    # Fresh data folder: nothing cached, every stage recomputed.
    again = build_fixture_bundle(tmp_path)
    first, second = _hashes(bundle), _hashes(again)
    assert first == second
    assert len(first) >= 10


def test_bundle_matches_the_contract(bundle):
    manifest = c.Manifest.model_validate_json((bundle / c.MANIFEST).read_bytes())
    assert manifest.contract == c.CONTRACT_VERSION
    entries = manifest.initial + manifest.lazy
    on_disk = {str(p.relative_to(bundle)) for p in bundle.rglob("*") if p.is_file()}
    assert on_disk == {e.path for e in entries} | {c.MANIFEST}
    for entry in entries:
        data = (bundle / entry.path).read_bytes()
        assert len(data) == entry.bytes
        assert hashlib.sha256(data).hexdigest() == entry.sha256
    initial = sum((bundle / p).stat().st_size for p in c.INITIAL_FILES)
    assert manifest.initial_bytes == initial

    meta = c.Meta.model_validate_json((bundle / c.META).read_bytes())
    n = meta.n_goals
    assert n == manifest.n_goals == 7 == len(meta.goal_ids)
    for column in c.GoalColumns.model_fields:
        assert len(getattr(meta.goals, column)) == n
    xyz = c.unpack_points((bundle / c.POINTS).read_bytes())
    assert xyz.shape == (n, 3)
    assert np.linalg.norm(xyz, axis=1).max() == pytest.approx(meta.radius, rel=1e-5)
    cluster, brightness, size = c.unpack_attrs((bundle / c.ATTRS).read_bytes())
    assert len(cluster) == n
    assert set(cluster.tolist()) - {-1} == {k.id for k in meta.constellations}
    assert meta.noise_count == int((cluster < 0).sum())
    assert brightness.min() >= 0.05 - 1 / 255
    assert size.min() >= 1.0
    # Rows are grouped by constellation, field stars last.
    order = [x if x >= 0 else 10**6 for x in cluster.tolist()]
    assert order == sorted(order)
    for k in meta.constellations:
        assert 1 <= len(k.name.split()) <= 3
        assert len(k.blurb.split()) <= 20
        assert cluster[k.medoid] == k.id
        assert k.size == int((cluster == k.id).sum())

    nbrs = c.Neighbors.model_validate_json((bundle / c.NEIGHBORS).read_bytes())
    assert set(nbrs.views) == {"geometry", "semantic", "finish", "fused"}
    for lists in nbrs.views.values():
        assert len(lists) == n
        for i, row in enumerate(lists):
            assert len(row) == n - 1 and i not in row

    names = c.Names.model_validate_json((bundle / c.NAMES).read_bytes())
    vocab = meta.vocab.model_dump()
    for chip in names.chips:
        assert vocab[chip.field][chip.value] == chip.text
    lengths = [len(ch.text) for ch in names.chips]
    assert lengths == sorted(lengths, reverse=True)
    assert {"Luke Shaw", "Kieran Trippier"} <= {ch.text for ch in names.chips}

    rows = []
    for s in range(manifest.n_shards):
        shard = c.GoalShard.model_validate_json((bundle / c.shard_name(s)).read_bytes())
        assert shard.rows == (s * manifest.goal_shard_size, shard.rows[0] + len(shard.goals))
        for goal in shard.goals:
            assert meta.goal_ids[goal.row] == goal.goal_id
            assert goal.chain[-1].type == "Shot" and goal.chain[-1].t == 0
            assert goal.description and goal.description_source == "template"
            rows.append(goal.row)
    assert rows == list(range(n))

    scale = c.SearchScale.model_validate_json((bundle / c.SEARCH_SCALE).read_bytes())
    ids = c.SearchIds.model_validate_json((bundle / c.SEARCH_IDS).read_bytes())
    vectors = np.frombuffer((bundle / c.SEARCH_VECTORS).read_bytes(), dtype=np.int8)
    assert (scale.n, scale.dim) == (n, 768)
    assert vectors.size == scale.n * scale.dim
    assert sorted(ids.rows) == list(range(n))

    highlights = c.Highlights.model_validate_json((bundle / c.HIGHLIGHTS).read_bytes())
    (h,) = highlights.highlights
    assert meta.goal_ids[h.row] == h.goal_id
    assert (h.youtube_id, h.start_s, h.end_s) == ("fixture-video-id", 30, 42)


def test_project_is_cached_until_an_input_changes(prepared, tmp_path):
    cfg = prepared()
    first = build_project(cfg)
    assert not first.cached
    assert build_project(cfg).cached
    # A view produced later (e.g. new semantic vectors) changes the inputs hash.
    goal_ids = sorted(io.read_table(output_paths(cfg)["stars"], StarRow)["goal_id"].to_list())
    write_synthetic_views(cfg, goal_ids, {"semantic_masked": 16})
    assert not build_project(cfg).cached
    assert build_project(cfg, force=True).cached is False


def test_partial_and_missing_views(prepared, tmp_path):
    cfg = prepared()
    gold = io.layer_dir(cfg, "gold")
    (gold / "embeddings" / "semantic_full.parquet").unlink()
    (gold / "embeddings" / "semantic_template.parquet").unlink()
    (gold / "goal_descriptions.parquet").unlink()
    summary = build_project(cfg)
    assert summary.n_goals == 7
    assert set(summary.view_coverage) == {"geometry", "finish", "semantic_masked"}
    out = export_bundle(cfg).out_dir
    scale = c.SearchScale.model_validate_json((out / c.SEARCH_SCALE).read_bytes())
    assert (scale.n, scale.dim) == (0, 0)
    assert (out / c.SEARCH_VECTORS).read_bytes() == b""
    shard = c.GoalShard.model_validate_json((out / c.shard_name(0)).read_bytes())
    assert shard.goals[0].description is None and shard.goals[0].assister is None
    meta = json.loads((out / c.META).read_bytes())
    assert set(meta["goals"]["assister"]) == {-1}


def test_export_enforces_the_initial_load_budget(prepared, tmp_path):
    cfg = prepared(**{"export.initial_load_budget_mb": "0.001"})
    build_project(cfg)
    with pytest.raises(BundleTooLargeError, match="initial load"):
        export_bundle(cfg)
    assert not (tmp_path / "bundle").exists()


def test_export_needs_the_project_stage(prepared, tmp_path):
    cfg = prepared()
    with pytest.raises(FileNotFoundError, match="xgalaxy project"):
        export_bundle(cfg)


def test_export_clears_stale_files(prepared, tmp_path):
    cfg = prepared()
    build_project(cfg)
    out = tmp_path / "bundle"
    stale = out / "goals" / "9999.json"
    stale.parent.mkdir(parents=True)
    stale.write_text("{}")
    keep = out / "unrelated.txt"
    keep.write_text("x")
    export_bundle(cfg)
    assert not stale.exists() and keep.exists()


def test_highlights_csv(prepared, tmp_path):
    cfg = prepared(**{"paths.highlights_csv": str(tmp_path / "h" / "x.csv")})
    assert read_highlights(cfg) == []
    assert (tmp_path / "h" / "x.csv").read_text() == "goal_id,youtube_id,start_s,end_s\n"
    (tmp_path / "h" / "x.csv").write_text("goal,video\n")
    with pytest.raises(ValueError, match="header"):
        read_highlights(cfg)
    (tmp_path / "h" / "x.csv").write_text("goal_id,youtube_id,start_s\nnot-a-goal,abc,3\n")
    build_project(cfg)
    out = export_bundle(cfg).out_dir
    assert c.Highlights.model_validate_json((out / c.HIGHLIGHTS).read_bytes()).highlights == []


def test_highlights_end_s_is_optional(prepared, tmp_path):
    """end_s is read from the column when present, blank or missing means no clip end."""
    cfg = prepared(**{"paths.highlights_csv": str(tmp_path / "x.csv")})
    goal = "6605af47-8d44-4f52-9b8d-65598a9c0ef1"
    csv_path = tmp_path / "x.csv"
    csv_path.write_text(f"goal_id,youtube_id,start_s\n{goal},abc,7\n")
    assert read_highlights(cfg) == [HighlightRow(goal, "abc", 7, None)]
    csv_path.write_text(f"goal_id,youtube_id,start_s,end_s\n{goal},abc,7,\n")
    assert read_highlights(cfg) == [HighlightRow(goal, "abc", 7, None)]
    csv_path.write_text(f"goal_id,youtube_id,start_s,end_s\n{goal}, abc ,7, 19 \n")
    assert read_highlights(cfg) == [HighlightRow(goal, "abc", 7, 19)]
    build_project(cfg)
    out = export_bundle(cfg).out_dir
    raw = (out / c.HIGHLIGHTS).read_text()
    assert '"start_s":7,"end_s":19}' in raw
    (h,) = c.Highlights.model_validate_json(raw).highlights
    assert (h.goal_id, h.start_s, h.end_s) == (goal, 7, 19)
    csv_path.write_text(f"goal_id,youtube_id,start_s,end_s\n{goal},abc,7,\n")
    out = export_bundle(cfg).out_dir
    assert '"end_s":null' in (out / c.HIGHLIGHTS).read_text()


def test_highlight_end_must_follow_start():
    c.Highlight(row=0, goal_id="g", youtube_id="v", start_s=5, end_s=6)
    with pytest.raises(ValueError, match="end_s"):
        c.Highlight(row=0, goal_id="g", youtube_id="v", start_s=5, end_s=5)


def test_cli_project_and_export(prepared, tmp_path):
    cfg = prepared()
    overrides = [
        "--set",
        f"paths.data_dir={cfg.paths.data_dir}",
        "--set",
        f"paths.web_data_dir={cfg.paths.web_data_dir}",
        "--set",
        f"paths.highlights_csv={cfg.paths.highlights_csv}",
    ]
    for key, value in FIXTURE_OVERRIDES.items():
        overrides += ["--set", f"{key}={value}"]
    result = runner.invoke(app, ["project", *overrides])
    assert result.exit_code == 0, result.output
    result = runner.invoke(app, ["export", *overrides])
    assert result.exit_code == 0, result.output
    assert (tmp_path / "bundle" / c.MANIFEST).exists()


def test_cli_export_without_project_is_a_clean_error(tmp_path):
    result = runner.invoke(app, ["export", "--set", f"paths.data_dir={tmp_path}"])
    assert result.exit_code != 0
    assert "xgalaxy project" in result.output

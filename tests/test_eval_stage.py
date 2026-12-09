"""The eval stage end to end on the 7-goal fixture, and the rerun check.

The fixture is gold + synthetic views + project (`tests/bundle_fixture.py`);
the query encoder is a hash-seeded fake, so nothing is downloaded.
"""

from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

import numpy as np
import pytest
from typer.testing import CliRunner

from bundle_fixture import prepare_fixture_data
from xgalaxy.cli import app
from xgalaxy.config import load_config
from xgalaxy.embed import semantic
from xgalaxy.eval.labels import LABELS
from xgalaxy.eval.run import compare_metrics, run_eval
from xgalaxy.project.run import build_project

runner = CliRunner()


class FakeEncoder:
    """Hash-seeded 768-d vectors: the same text always gives the same vector."""

    def encode(self, texts, batch_size):
        rows = []
        for text in texts:
            seed = int.from_bytes(hashlib.sha256(text.encode()).digest()[:4], "little")
            rows.append(np.random.default_rng(seed).normal(size=768))
        return np.array(rows)


def test_compare_metrics_tolerance_and_structure():
    old = {"a": 0.5, "b": [{"c": 1}], "s": "x", "gone": 1.0}
    new = {"a": 0.505, "b": [{"c": 1.2}], "s": "y", "new": True}
    drift = compare_metrics(old, new, 0.01)
    assert drift == [
        "b[0].c: 1 -> 1.2",
        "gone: only in previous run",
        "new: only in new run",
        "s: 'x' -> 'y'",
    ]
    assert compare_metrics(old, old, 0.01) == []


# ---------------------------------------------------------------- stage on the fixture


@pytest.fixture(scope="module")
def project_data(tmp_path_factory: pytest.TempPathFactory) -> Path:
    root = tmp_path_factory.mktemp("eval_fixture")
    build_project(prepare_fixture_data(root))
    return root / "data"


@pytest.fixture
def overrides(project_data: Path, tmp_path: Path) -> dict[str, str]:
    data = tmp_path / "data"
    shutil.copytree(project_data, data)
    return {
        "paths.data_dir": str(data),
        "paths.eval_dir": str(tmp_path / "eval"),
        # 7 goals cannot have 10 neighbours each; the fixture stores 6.
        "eval.k": "5",
    }


@pytest.fixture(autouse=True)
def fake_encoder(monkeypatch):
    monkeypatch.setattr(semantic, "make_encoder", lambda cfg: FakeEncoder())


def test_eval_stage_on_the_fixture_is_deterministic(overrides):
    goal_id = "6605af47-8d44-4f52-9b8d-65598a9c0ef1"
    cfg = load_config(overrides={**overrides, "eval.showcase_goal_ids": f"[{goal_id}, missing]"})
    first = run_eval(cfg)
    assert first.drift is None and first.written
    report = first.report_path.read_text()
    saved = json.loads(first.metrics_path.read_text())

    m = first.metrics
    assert m.n_goals == 7
    assert [r.name for r in m.ablation] == [
        "random",
        "geometry",
        "semantic-template",
        "semantic-masked",
        "semantic-full",
        "finish",
        "fused",
    ]
    assert all(set(r.agreement) == set(LABELS) for r in m.ablation)
    rows = {r.name: r for r in m.ablation}
    assert rows["random"].stated == [] and rows["geometry"].stated == []
    assert "technique" in rows["semantic-full"].stated
    # fused (geometry + finish by default) states exactly what finish states.
    assert rows["fused"].stated == rows["finish"].stated
    assert "play_pattern" not in rows["fused"].stated
    for r in m.ablation:
        assert set(r.context) == {"same_team", "same_competition", "open_play_technique"}
        held = [r.agreement[lab] for lab in LABELS if lab not in r.stated]
        assert r.held_out_mean == pytest.approx(sum(held) / len(held))
    assert m.search is not None and len(m.search.results) == 20
    assert m.figures == [f"figures/showcase_1_{goal_id}.png"]
    for heading in ("## Ablation: agreement@5", "## Context", "## Cluster quality", "## Search"):
        assert heading in report
    assert "Held-out mean" in report and " †" in report
    assert "Stated labels: " in report and "; semantic-full: technique, body_part" in report

    second = run_eval(cfg)
    assert second.drift == []
    assert second.report_path.read_text() == report
    assert json.loads(second.metrics_path.read_text()) == saved


def test_eval_without_search_vectors(overrides):
    cfg = load_config(overrides={**overrides, "export.search_view": "missing_view"})
    outcome = run_eval(cfg)
    assert outcome.metrics.search is None
    assert "Skipped: no search vectors" in outcome.report_path.read_text()
    assert "No showcase goals" in outcome.report_path.read_text()


def test_cli_eval_check_fails_on_drift(overrides):
    args = ["eval", *(a for k, v in overrides.items() for a in ("--set", f"{k}={v}"))]
    result = runner.invoke(app, args)
    assert result.exit_code == 0, result.output
    eval_dir = Path(overrides["paths.eval_dir"])
    metrics_path = eval_dir / "metrics.json"
    tampered = json.loads(metrics_path.read_text())
    tampered["clusters"]["noise_share"] += 0.5
    metrics_path.write_text(json.dumps(tampered))
    report = (eval_dir / "report.md").read_text()

    result = runner.invoke(app, [*args, "--check"])
    assert result.exit_code == 1
    assert json.loads(metrics_path.read_text()) == tampered
    assert (eval_dir / "report.md").read_text() == report

    # Without --check the drift is only logged and the files are rewritten.
    result = runner.invoke(app, args)
    assert result.exit_code == 0, result.output
    assert json.loads(metrics_path.read_text()) != tampered

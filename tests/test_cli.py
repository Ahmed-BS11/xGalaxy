import json
from pathlib import Path

import pytest
from typer.testing import CliRunner

from xgalaxy.cli import app

runner = CliRunner()


def test_help_lists_every_stage():
    result = runner.invoke(app, ["--help"])
    assert result.exit_code == 0
    for stage in ["ingest", "build-gold", "embed", "project", "export", "eval", "all"]:
        assert stage in result.output


def test_config_command_prints_resolved_config():
    result = runner.invoke(app, ["config", "--set", "neighbors.k=7"])
    assert result.exit_code == 0
    assert json.loads(result.output)["neighbors"]["k"] == 7


@pytest.mark.parametrize("stage", ["eval"])
def test_unbuilt_stages_exit_with_code_2(stage):
    result = runner.invoke(app, [stage])
    assert result.exit_code == 2


def test_embed_view_not_built_yet_exits_with_code_2(monkeypatch):
    from xgalaxy import cli

    def missing(name):
        raise ModuleNotFoundError(name=name)

    monkeypatch.setattr(cli.importlib, "import_module", missing)
    result = runner.invoke(app, ["embed", "--view", "geometry"])
    assert result.exit_code == 2


def test_embed_rejects_unknown_view():
    result = runner.invoke(app, ["embed", "--view", "nope"])
    assert result.exit_code != 0


def test_embed_passes_flags_to_the_view_runner(monkeypatch):
    import types

    from xgalaxy import cli

    calls = []
    fake = types.SimpleNamespace(run=lambda cfg, opts: calls.append(opts))
    monkeypatch.setattr(cli.importlib, "import_module", lambda name: fake)
    result = runner.invoke(app, ["embed", "--view", "semantic", "--limit", "50", "--dry-run"])
    assert result.exit_code == 0, result.output
    assert len(calls) == 1
    assert (calls[0].limit, calls[0].dry_run, calls[0].force) == (50, True, False)


FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"


def test_ingest_and_build_gold_on_fixture(tmp_path):
    decisions = tmp_path / "decisions.md"
    decisions.write_text("# Decisions log\n")
    overrides = [
        "--set",
        f"paths.data_dir={tmp_path / 'data'}",
        "--set",
        f"paths.reports_dir={tmp_path / 'reports'}",
        "--set",
        f"paths.decisions_md={decisions}",
    ]
    result = runner.invoke(app, ["ingest", "--source-dir", str(FIXTURE), *overrides])
    assert result.exit_code == 0, result.output
    result = runner.invoke(app, ["build-gold", *overrides])
    assert result.exit_code == 0, result.output
    for table in ["goals", "goal_chain", "goal_freeze", "goal_cards"]:
        assert (tmp_path / "data" / "gold" / f"{table}.parquet").exists()
    assert (tmp_path / "reports" / "data_summary.md").exists()
    assert decisions.read_text().count("Non-goal shots") == 1
    # rerun: idempotent, decision logged once
    result = runner.invoke(app, ["build-gold", *overrides])
    assert result.exit_code == 0, result.output
    assert decisions.read_text().count("Non-goal shots") == 1


@pytest.mark.parametrize("stage", ["project", "export"])
def test_map_stages_without_gold_fail_cleanly(stage, tmp_path):
    result = runner.invoke(app, [stage, "--set", f"paths.data_dir={tmp_path}"])
    assert result.exit_code != 0
    assert "earlier stages" in result.output


def test_build_gold_without_bronze_fails(tmp_path):
    result = runner.invoke(app, ["build-gold", "--set", f"paths.data_dir={tmp_path}"])
    assert result.exit_code != 0

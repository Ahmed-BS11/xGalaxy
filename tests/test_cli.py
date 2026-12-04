import json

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


@pytest.mark.parametrize("stage", ["ingest", "build-gold", "embed", "project", "export", "eval"])
def test_unbuilt_stages_exit_with_code_2(stage):
    result = runner.invoke(app, [stage])
    assert result.exit_code == 2

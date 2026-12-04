"""xGalaxy command line: one command per pipeline stage (`uv run xgalaxy <stage>`)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated

import typer

from xgalaxy.config import Config, load_config, parse_overrides

app = typer.Typer(
    help="Build the xGalaxy star map: ingest → build-gold → embed → project → export → eval.",
    no_args_is_help=True,
    add_completion=False,
)

SetOption = Annotated[
    list[str] | None,
    typer.Option("--set", help="Override a config value, e.g. --set neighbors.k=20"),
]
ForceOption = Annotated[bool, typer.Option("--force", help="Rebuild even if cached")]


class StageNotImplementedError(RuntimeError):
    """Raised by stages whose milestone has not been built yet."""


def _config(overrides: list[str] | None) -> Config:
    return load_config(overrides=parse_overrides(overrides))


def _not_yet(stage: str, milestone: str) -> None:
    raise StageNotImplementedError(f"`{stage}` is not implemented yet ({milestone}).")


def run_ingest(cfg: Config, force: bool) -> None:
    _not_yet("ingest", "M1")


def run_build_gold(cfg: Config, force: bool) -> None:
    _not_yet("build-gold", "M1")


def run_embed(cfg: Config, force: bool) -> None:
    _not_yet("embed", "M2/M3")


def run_project(cfg: Config, force: bool) -> None:
    _not_yet("project", "M4")


def run_export(cfg: Config, force: bool) -> None:
    _not_yet("export", "M4")


def run_eval(cfg: Config, force: bool) -> None:
    _not_yet("eval", "M5")


STAGES: list[tuple[str, Callable[[Config, bool], None]]] = [
    ("ingest", run_ingest),
    ("build-gold", run_build_gold),
    ("embed", run_embed),
    ("project", run_project),
    ("export", run_export),
    ("eval", run_eval),
]


def _run(stage: Callable[[Config, bool], None], overrides: list[str] | None, force: bool) -> None:
    try:
        stage(_config(overrides), force)
    except StageNotImplementedError as exc:
        typer.secho(str(exc), fg=typer.colors.YELLOW, err=True)
        raise typer.Exit(code=2) from exc


@app.command()
def ingest(set_: SetOption = None, force: ForceOption = False) -> None:
    """Sparse-clone StatsBomb open-data and copy raw JSON to bronze."""
    _run(run_ingest, set_, force)


@app.command("build-gold")
def build_gold(set_: SetOption = None, force: ForceOption = False) -> None:
    """Build silver + gold tables and reports/data_summary.md."""
    _run(run_build_gold, set_, force)


@app.command()
def embed(set_: SetOption = None, force: ForceOption = False) -> None:
    """Compute the geometry and semantic embedding views."""
    _run(run_embed, set_, force)


@app.command()
def project(set_: SetOption = None, force: ForceOption = False) -> None:
    """Fuse views, compute neighbours, UMAP layout, HDBSCAN clusters and names."""
    _run(run_project, set_, force)


@app.command()
def export(set_: SetOption = None, force: ForceOption = False) -> None:
    """Write the static web bundle to web/public/data/."""
    _run(run_export, set_, force)


@app.command("eval")
def eval_(set_: SetOption = None, force: ForceOption = False) -> None:
    """Run the ablation and search eval; write eval/report.md."""
    _run(run_eval, set_, force)


@app.command("all")
def all_(set_: SetOption = None, force: ForceOption = False) -> None:
    """Run every stage in order."""
    for _, stage in STAGES:
        _run(stage, set_, force)


@app.command()
def config(set_: SetOption = None) -> None:
    """Print the resolved config as JSON."""
    typer.echo(_config(set_).model_dump_json(indent=2))


if __name__ == "__main__":
    app()

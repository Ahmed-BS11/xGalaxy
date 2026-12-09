"""xGalaxy command line: one command per pipeline stage (`uv run xgalaxy <stage>`)."""

from __future__ import annotations

import datetime as dt
import importlib
import logging
from collections.abc import Callable
from pathlib import Path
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
SourceDirOption = Annotated[
    Path | None,
    typer.Option(
        "--source-dir",
        help="Use a local folder laid out like open-data/data/ instead of cloning (e.g. tests)",
    ),
]

logger = logging.getLogger(__name__)


@app.callback()
def _main(verbose: Annotated[bool, typer.Option("--verbose", "-v")] = False) -> None:
    logging.basicConfig(
        level=logging.DEBUG if verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )


class StageNotImplementedError(RuntimeError):
    """Raised by stages whose milestone has not been built yet."""


def _config(overrides: list[str] | None) -> Config:
    return load_config(overrides=parse_overrides(overrides))


def _not_yet(stage: str, milestone: str) -> None:
    raise StageNotImplementedError(f"`{stage}` is not implemented yet ({milestone}).")


def run_ingest(cfg: Config, force: bool, source_dir: Path | None = None) -> None:
    from xgalaxy.ingest import ingest as ingest_bronze

    manifest = ingest_bronze(cfg, force=force, source_dir=source_dir)
    logger.info("bronze ready: %s", manifest.model_dump_json())


SCOPE_DECISION_KEY = "Non-goal shots"


def record_scope_decision(cfg: Config, line: str) -> bool:
    """Append the non-goal-shots scope decision once; later runs leave it alone."""
    path = cfg.resolve(cfg.paths.decisions_md)
    text = path.read_text(encoding="utf-8")
    if f"· {SCOPE_DECISION_KEY} ·" in text:
        return False
    path.write_text(text.rstrip("\n") + "\n" + line + "\n", encoding="utf-8")
    return True


def run_build_gold(cfg: Config, force: bool) -> None:
    from xgalaxy.transform.gold import build_gold
    from xgalaxy.transform.io import layer_dir
    from xgalaxy.transform.silver import build_silver
    from xgalaxy.transform.summary import decision_line, write_summary

    bronze = layer_dir(cfg, "bronze")
    if not (bronze / "competitions.json").exists():
        raise typer.BadParameter(f"No bronze data in {bronze}; run `xgalaxy ingest` first.")
    logger.info("silver: %s rows", build_silver(cfg, bronze, force=force))
    logger.info("gold: %s", build_gold(cfg, bronze, force=force))
    summary = write_summary(cfg)
    if record_scope_decision(cfg, decision_line(summary, dt.date.today().isoformat())):
        logger.info("logged the non-goal-shots scope decision in %s", cfg.paths.decisions_md)


# Each view's runner lives in its own module, `run(cfg, opts) -> None`. Imported
# lazily so the CLI starts fast and a view that is not built yet only fails when asked.
EMBED_VIEWS: dict[str, tuple[str, str]] = {
    "geometry": ("xgalaxy.embed.geometry", "M2"),
    "semantic": ("xgalaxy.embed.semantic", "M3"),
    "finish": ("xgalaxy.embed.finish", "M3"),
}


def run_embed(
    cfg: Config,
    force: bool,
    views: list[str] | None = None,
    limit: int | None = None,
    dry_run: bool = False,
) -> None:
    from xgalaxy.embed.base import EmbedOptions

    opts = EmbedOptions(force=force, limit=limit, dry_run=dry_run)
    selected = views or list(EMBED_VIEWS)
    unknown = sorted(set(selected) - set(EMBED_VIEWS))
    if unknown:
        raise typer.BadParameter(f"Unknown view(s): {', '.join(unknown)}")
    for name in selected:
        module_name, milestone = EMBED_VIEWS[name]
        try:
            module = importlib.import_module(module_name)
        except ModuleNotFoundError as exc:
            if exc.name != module_name:
                raise
            _not_yet(f"embed --view {name}", milestone)
        logger.info("embedding view %s (%s)", name, opts.model_dump_json())
        module.run(cfg, opts)


def run_project(cfg: Config, force: bool) -> None:
    from xgalaxy.project.run import build_project

    summary = build_project(cfg, force=force)
    logger.info("project: %s", summary.model_dump_json())


def run_export(cfg: Config, force: bool) -> None:
    # Always rebuilt: the export is fast and deterministic, so `force` changes nothing.
    from xgalaxy.export.bundle import export_bundle

    summary = export_bundle(cfg)
    logger.info(
        "export: version %s, %d goals, initial %d bytes, lazy %d bytes",
        summary.version,
        summary.n_goals,
        summary.initial_bytes,
        summary.lazy_bytes,
    )


def run_eval(cfg: Config, force: bool, check: bool = False) -> None:
    # Always recomputed: the eval is cheap next to the stages it reads, so `force` changes nothing.
    from xgalaxy.eval.run import run_eval as evaluate

    outcome = evaluate(cfg, check=check)
    search = outcome.metrics.search
    logger.info(
        "eval: %d goals, search mean precision %s",
        outcome.metrics.n_goals,
        f"{search.mean_precision:.3f}" if search else "skipped",
    )
    if check and outcome.drift:
        typer.secho(
            f"Rerun check failed: {len(outcome.drift)} values moved beyond "
            f"{cfg.eval.rerun_tolerance}; {outcome.report_path} left unchanged.",
            fg=typer.colors.RED,
            err=True,
        )
        raise typer.Exit(code=1)


def _require_gold(
    stage: Callable[[Config, bool], None],
) -> Callable[[Config, bool], None]:
    """Turn a missing input file into a clean CLI error instead of a traceback."""

    def wrapped(cfg: Config, force: bool) -> None:
        try:
            stage(cfg, force)
        except FileNotFoundError as exc:
            raise typer.BadParameter(f"{exc}; run the earlier stages first.") from exc

    return wrapped


STAGES: list[tuple[str, Callable[[Config, bool], None]]] = [
    ("ingest", run_ingest),
    ("build-gold", run_build_gold),
    ("embed", run_embed),
    ("project", run_project),
    ("export", run_export),
    ("eval", _require_gold(run_eval)),
]


def _run(stage: Callable[[Config, bool], None], overrides: list[str] | None, force: bool) -> None:
    try:
        stage(_config(overrides), force)
    except StageNotImplementedError as exc:
        typer.secho(str(exc), fg=typer.colors.YELLOW, err=True)
        raise typer.Exit(code=2) from exc


@app.command()
def ingest(
    set_: SetOption = None, force: ForceOption = False, source_dir: SourceDirOption = None
) -> None:
    """Sparse-clone StatsBomb open-data and copy raw JSON to bronze."""
    _run(lambda cfg, f: run_ingest(cfg, f, source_dir), set_, force)


@app.command("build-gold")
def build_gold(set_: SetOption = None, force: ForceOption = False) -> None:
    """Build silver + gold tables and reports/data_summary.md."""
    _run(run_build_gold, set_, force)


@app.command()
def embed(
    set_: SetOption = None,
    force: ForceOption = False,
    view: Annotated[
        list[str] | None,
        typer.Option("--view", help="Only these views (geometry, semantic, finish); default all"),
    ] = None,
    limit: Annotated[
        int | None, typer.Option("--limit", help="Only the first N goals (iteration runs)")
    ] = None,
    dry_run: Annotated[
        bool, typer.Option("--dry-run", help="Estimate LLM tokens and cost; call nothing")
    ] = False,
) -> None:
    """Compute the geometry and semantic embedding views."""
    _run(lambda cfg, f: run_embed(cfg, f, view, limit, dry_run), set_, force)


@app.command()
def project(set_: SetOption = None, force: ForceOption = False) -> None:
    """Fuse views, compute neighbours, UMAP layout, HDBSCAN clusters and names."""
    _run(_require_gold(run_project), set_, force)


@app.command()
def export(set_: SetOption = None, force: ForceOption = False) -> None:
    """Write the static web bundle to web/public/data/."""
    _run(_require_gold(run_export), set_, force)


@app.command("eval")
def eval_(
    set_: SetOption = None,
    force: ForceOption = False,
    check: Annotated[
        bool,
        typer.Option("--check", help="Fail, and keep the old report, if numbers drift"),
    ] = False,
) -> None:
    """Run the ablation and search eval; write eval/report.md."""
    _run(_require_gold(lambda cfg, f: run_eval(cfg, f, check)), set_, force)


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

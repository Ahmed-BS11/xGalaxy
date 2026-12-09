"""The `xgalaxy eval` stage: ablation, cluster quality, search eval and the report.

Reads gold (goals, chains, neighbours, stars, search vectors) and writes
`eval/report.md` plus `eval/metrics.json`, the same numbers in machine form.
Everything is deterministic (seeded, ties broken by goal id, no timestamps),
so a rerun on the same data gives the same files; each run compares its numbers
with the previous `metrics.json` within `eval.rerun_tolerance`.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import numpy as np
import polars as pl
from pydantic import BaseModel, ConfigDict

from xgalaxy.config import Config
from xgalaxy.embed import semantic
from xgalaxy.embed.base import embeddings_path, read_embeddings
from xgalaxy.eval import metrics
from xgalaxy.eval.figures import plot_showcase
from xgalaxy.eval.labels import DERIVED_LABELS, LABELS, load_labels
from xgalaxy.eval.search import QueryResult, evaluate_search, load_queries
from xgalaxy.project.run import FUSED_VIEW, output_paths
from xgalaxy.project.schemas import NeighborRow, StarRow
from xgalaxy.transform import io
from xgalaxy.transform.gold import TABLE_FILES
from xgalaxy.transform.schemas import Goal

logger = logging.getLogger(__name__)

REPORT_NAME = "report.md"
METRICS_NAME = "metrics.json"
# Numbers are stored rounded: float noise below this cannot flip a rerun check.
METRICS_DECIMALS = 6

# Ablation rows: report name -> neighbour view in gold/neighbors.parquet (None = label prior).
ABLATION_ROWS: tuple[tuple[str, str | None], ...] = (
    ("random", None),
    ("geometry", "geometry"),
    ("semantic-template", "semantic_template"),
    ("semantic-masked", "semantic_masked"),
    ("semantic-full", "semantic_full"),
    ("finish", "finish"),
    ("fused", FUSED_VIEW),
)
# Context columns: is a view grouping goals by who and where they were scored,
# and do open-play goals with an unusual technique find the same technique?
CONTEXT = ("same_team", "same_competition", "open_play_technique")


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class LabelSummary(_Model):
    name: str
    derived: bool
    n_values: int
    n_positive: int | None = None
    prior: float


class AblationRow(_Model):
    name: str
    view: str | None
    n_goals: int
    stated: list[str]  # labels the view's input states outright (`eval.stated_labels`)
    agreement: dict[str, float]
    mean: float
    held_out_mean: float  # over the labels not in `stated`
    context: dict[str, float]


class ClusterScores(_Model):
    n_clusters: int
    noise_share: float
    nmi: dict[str, float]
    shuffled_nmi: dict[str, float]


class SearchScores(_Model):
    view: str
    k: int
    target: float
    results: list[QueryResult]
    mean_precision: float


class EvalMetrics(_Model):
    n_goals: int
    k: int
    labels: list[LabelSummary]
    ablation: list[AblationRow]
    clusters: ClusterScores
    search: SearchScores | None
    figures: list[str]


class EvalOutcome(_Model):
    """What a run produced, and how it compares with the previous run."""

    metrics: EvalMetrics
    report_path: Path
    metrics_path: Path
    drift: list[str] | None  # None: no previous metrics to compare with
    written: bool


def _round(value: Any) -> Any:
    if isinstance(value, float):
        return round(value, METRICS_DECIMALS)
    if isinstance(value, dict):
        return {k: _round(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_round(v) for v in value]
    return value


def _flatten(value: Any, prefix: str = "") -> dict[str, Any]:
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in value.items():
            out |= _flatten(v, f"{prefix}.{k}" if prefix else str(k))
        return out
    if isinstance(value, list):
        out = {}
        for i, v in enumerate(value):
            out |= _flatten(v, f"{prefix}[{i}]")
        return out
    return {prefix: value}


def compare_metrics(old: dict[str, Any], new: dict[str, Any], tolerance: float) -> list[str]:
    """Differences between two metrics dicts: numbers beyond `tolerance`, anything else changed."""
    a, b = _flatten(old), _flatten(new)
    drift = []
    for key in sorted(set(a) | set(b)):
        if key not in a or key not in b:
            drift.append(f"{key}: only in {'new' if key in b else 'previous'} run")
            continue
        x, y = a[key], b[key]
        numeric = all(isinstance(v, int | float) and not isinstance(v, bool) for v in (x, y))
        if numeric and abs(x - y) > tolerance:
            drift.append(f"{key}: {x} -> {y}")
        elif not numeric and x != y:
            drift.append(f"{key}: {x!r} -> {y!r}")
    return drift


def _label_summaries(labels: pl.DataFrame) -> list[LabelSummary]:
    out = []
    for name in LABELS:
        values = labels[name].to_list()
        derived = name in DERIVED_LABELS
        out.append(
            LabelSummary(
                name=name,
                derived=derived,
                n_values=len(set(values)),
                n_positive=int(sum(values)) if derived else None,
                prior=metrics.random_agreement(metrics.encode(values)),
            )
        )
    return out


def stated_labels(cfg: Config, view: str | None) -> list[str]:
    """Labels a view's input states; fused states those of every view it weights."""
    if view is None:
        return []
    weighted = [v for v, w in cfg.fusion.weights.items() if w > 0]
    sources = weighted if view == FUSED_VIEW else [view]
    stated = {lab for v in sources for lab in cfg.eval.stated_labels.get(v, [])}
    return [lab for lab in LABELS if lab in stated]


def context_codes(cfg: Config, labels: pl.DataFrame) -> tuple[dict[str, np.ndarray], np.ndarray]:
    """Team and competition codes per goal, and the open-play unusual-technique rows."""
    gold = io.layer_dir(cfg, "gold")
    goals = io.read_table(gold / TABLE_FILES["goals"], Goal, validate=False)
    ctx = labels.select("goal_id", "technique", "play_pattern", "shot_type").join(
        goals.select("goal_id", "team", "competition"), on="goal_id", how="left"
    )
    open_play = (
        (pl.col("shot_type") == "Open Play")
        & ~pl.col("play_pattern").is_in(cfg.eval.set_piece_patterns)
        & (pl.col("technique") != "Normal")
    )
    rows = np.flatnonzero(ctx.select(open_play).to_series().to_numpy())
    codes = {
        "same_team": metrics.encode(ctx["team"].to_list()),
        "same_competition": metrics.encode(ctx["competition"].to_list()),
        "open_play_technique": metrics.encode(ctx["technique"].to_list()),
    }
    return codes, rows


def _context(
    codes: dict[str, np.ndarray], rows: np.ndarray, nbrs: np.ndarray | None
) -> dict[str, float]:
    subset = {"open_play_technique": rows}
    if nbrs is None:
        return {k: metrics.random_share(c, subset.get(k)) for k, c in codes.items()}
    return {k: metrics.share_same(c, nbrs, subset.get(k)) for k, c in codes.items()}


def _ablation(cfg: Config, labels: pl.DataFrame, neighbours: pl.DataFrame) -> list[AblationRow]:
    goal_ids = labels["goal_id"].to_list()
    codes = {name: metrics.encode(labels[name].to_list()) for name in LABELS}
    ctx_codes, ctx_rows = context_codes(cfg, labels)
    rows = []
    for name, view in ABLATION_ROWS:
        if view is None:
            scores = {lab: metrics.random_agreement(c) for lab, c in codes.items()}
            n_goals = len(goal_ids)
            nbrs = None
        else:
            nbrs = metrics.neighbour_matrix(neighbours, goal_ids, view, cfg.eval.k)
            n_goals = int((nbrs >= 0).any(axis=1).sum())
            if n_goals == 0:
                logger.warning("no %s neighbours in gold; ablation row %s skipped", view, name)
                continue
            scores = {lab: metrics.agreement_at_k(c, nbrs) for lab, c in codes.items()}
        stated = stated_labels(cfg, view)
        held_out = [scores[lab] for lab in LABELS if lab not in stated]
        rows.append(
            AblationRow(
                name=name,
                view=view,
                n_goals=n_goals,
                stated=stated,
                agreement=scores,
                mean=float(np.mean(list(scores.values()))),
                held_out_mean=float(np.mean(held_out)) if held_out else 0.0,
                context=_context(ctx_codes, ctx_rows, nbrs),
            )
        )
    return rows


def _clusters(cfg: Config, labels: pl.DataFrame, stars: pl.DataFrame) -> ClusterScores:
    by_id = dict(zip(stars["goal_id"].to_list(), stars["cluster"].to_list(), strict=True))
    clusters = np.array([by_id[g] for g in labels["goal_id"].to_list()], dtype=np.int64)
    codes = {name: metrics.encode(labels[name].to_list()) for name in LABELS}
    return ClusterScores(
        n_clusters=len(set(clusters.tolist()) - {metrics.NOISE}),
        noise_share=metrics.noise_share(clusters),
        nmi={lab: metrics.cluster_nmi(clusters, c) for lab, c in codes.items()},
        shuffled_nmi={lab: metrics.shuffled_nmi(clusters, c, cfg.seed) for lab, c in codes.items()},
    )


def _search(cfg: Config, labels: pl.DataFrame) -> SearchScores | None:
    view = cfg.export.search_view
    if not embeddings_path(cfg, view).exists():
        logger.warning("no %s vectors; search eval skipped", view)
        return None
    queries = load_queries(cfg.resolve(cfg.paths.search_queries))
    ids, vectors = read_embeddings(cfg, view)
    order = np.argsort(np.asarray(ids))
    ids = [ids[i] for i in order]
    vectors = vectors[order]
    aligned = pl.DataFrame({"goal_id": ids}).join(labels, on="goal_id", how="inner")
    if aligned.height != len(ids):
        raise ValueError(f"{view} has vectors for goals without labels")
    encoder = semantic.make_encoder(cfg)
    query_vectors = encoder.encode([q.query for q in queries], cfg.semantic.embed_batch_size)
    results = evaluate_search(queries, query_vectors, aligned, ids, vectors, cfg.eval.k)
    return SearchScores(
        view=view,
        k=cfg.eval.k,
        target=cfg.eval.search_precision_target,
        results=results,
        mean_precision=float(np.mean([r.precision for r in results])),
    )


def _figures(cfg: Config, out_dir: Path, goal_ids: set[str]) -> list[str]:
    present = [g for g in cfg.eval.showcase_goal_ids if g in goal_ids]
    missing = len(cfg.eval.showcase_goal_ids) - len(present)
    if missing:
        logger.warning("%d showcase goals are not in gold; their figures are skipped", missing)
    if not present:
        return []
    paths = plot_showcase(cfg, out_dir / "figures", only=set(present))
    return [p.relative_to(out_dir).as_posix() for p in paths]


def evaluate(cfg: Config, out_dir: Path) -> EvalMetrics:
    """Compute every metric on the gold data (figures are written under `out_dir`)."""
    paths = output_paths(cfg)
    stars = io.read_table(paths["stars"], StarRow, validate=False)
    neighbours = io.read_table(paths["neighbors"], NeighborRow, validate=False)
    labels = load_labels(cfg)
    on_map = set(stars["goal_id"].to_list())
    labels = labels.filter(pl.col("goal_id").is_in(on_map))
    return EvalMetrics(
        n_goals=labels.height,
        k=cfg.eval.k,
        labels=_label_summaries(labels),
        ablation=_ablation(cfg, labels, neighbours),
        clusters=_clusters(cfg, labels, stars),
        search=_search(cfg, labels),
        figures=_figures(cfg, out_dir, on_map),
    )


def run_eval(cfg: Config, check: bool = False) -> EvalOutcome:
    """Evaluate, compare with the previous metrics and write the report.

    With `check`, numbers that moved beyond `eval.rerun_tolerance` leave the
    previous report and metrics in place (the caller turns that into a failure).
    """
    from xgalaxy.eval.report import render_report

    out_dir = cfg.resolve(cfg.paths.eval_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    result = evaluate(cfg, out_dir)
    new = _round(result.model_dump(mode="json"))
    metrics_path = out_dir / METRICS_NAME
    report_path = out_dir / REPORT_NAME
    drift: list[str] | None = None
    if metrics_path.exists():
        old = json.loads(metrics_path.read_text(encoding="utf-8"))
        drift = compare_metrics(old, new, cfg.eval.rerun_tolerance)
        if drift:
            logger.warning(
                "rerun check: %d values differ from the previous run by more than %s",
                len(drift),
                cfg.eval.rerun_tolerance,
            )
            for line in drift[:20]:
                logger.warning("  %s", line)
        else:
            logger.info("rerun check: matches the previous run within %s", cfg.eval.rerun_tolerance)
    if check and drift:
        return EvalOutcome(
            metrics=result,
            report_path=report_path,
            metrics_path=metrics_path,
            drift=drift,
            written=False,
        )
    metrics_path.write_text(json.dumps(new, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    report_path.write_text(render_report(cfg, result), encoding="utf-8")
    logger.info("wrote %s and %s", report_path, metrics_path)
    return EvalOutcome(
        metrics=result,
        report_path=report_path,
        metrics_path=metrics_path,
        drift=drift,
        written=True,
    )

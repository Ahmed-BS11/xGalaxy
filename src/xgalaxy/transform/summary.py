"""Data summary of the gold goals table: reports/data_summary.md.

The total goal count drives the non-goal-shots scope rule: below
`extraction.non_goal_shots_threshold` goals, non-goal shots enter v1 as dim
background stars; otherwise they stay stretch. This module computes the numbers
from the `Goal` contract only, renders them as deterministic Markdown (no
timestamps, so reruns on the same data give a byte-identical file) and builds
the matching docs/decisions.md line for the orchestrator to append.
"""

from __future__ import annotations

import logging
from pathlib import Path

import polars as pl
from pydantic import BaseModel, ConfigDict

from xgalaxy.config import Config
from xgalaxy.transform import io
from xgalaxy.transform.schemas import Goal

logger = logging.getLogger(__name__)

SUMMARY_FILENAME = "data_summary.md"


class _Frozen(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class CompetitionSummary(_Frozen):
    """Goal counts for one competition, across all of its seasons."""

    competition: str
    competition_gender: str
    seasons: int
    matches: int
    goals: int
    pct_360: float
    pct_penalty: float


class DataSummary(_Frozen):
    """Headline numbers of the gold goals table and the scope decision they imply."""

    total_goals: int
    n_matches: int
    n_competitions: int
    competitions: list[CompetitionSummary]
    pct_with_360: float
    pct_penalties: float
    threshold: int
    non_goal_shots_in_v1: bool
    source_commit: str | None


def _pct(part: int, whole: int) -> float:
    # An empty table must still render (e.g. a first run on a broken bronze),
    # so 0 / 0 reads as 0 % rather than raising.
    return 100.0 * part / whole if whole else 0.0


def summarize(goals: pl.DataFrame, cfg: Config) -> DataSummary:
    """Compute the data summary from a frame that follows the `Goal` contract."""
    total = goals.height
    per_comp = (
        # Group by name and gender together: a name alone could in principle be
        # shared by a men's and a women's competition, and the report should
        # not silently merge them.
        goals.group_by("competition", "competition_gender")
        .agg(
            pl.col("season_id").n_unique().alias("seasons"),
            pl.col("match_id").n_unique().alias("matches"),
            pl.len().alias("goals"),
            pl.col("has_360").sum().alias("n_360"),
            pl.col("is_penalty").sum().alias("n_penalty"),
        )
        # Tie-break on name so the order (and thus the Markdown) is deterministic.
        .sort(["goals", "competition", "competition_gender"], descending=[True, False, False])
    )
    competitions = [
        CompetitionSummary(
            competition=row["competition"],
            competition_gender=row["competition_gender"],
            seasons=row["seasons"],
            matches=row["matches"],
            goals=row["goals"],
            pct_360=_pct(row["n_360"], row["goals"]),
            pct_penalty=_pct(row["n_penalty"], row["goals"]),
        )
        for row in per_comp.iter_rows(named=True)
    ]
    n_360 = int(goals["has_360"].sum()) if total else 0
    n_penalty = int(goals["is_penalty"].sum()) if total else 0
    threshold = cfg.extraction.non_goal_shots_threshold
    return DataSummary(
        total_goals=total,
        n_matches=goals["match_id"].n_unique() if total else 0,
        # Count competitions by id: names are display strings, ids are the key.
        n_competitions=goals["competition_id"].n_unique() if total else 0,
        competitions=competitions,
        pct_with_360=_pct(n_360, total),
        pct_penalties=_pct(n_penalty, total),
        threshold=threshold,
        non_goal_shots_in_v1=total < threshold,
        source_commit=cfg.source.commit,
    )


def _decision_text(summary: DataSummary) -> str:
    return "in v1" if summary.non_goal_shots_in_v1 else "stays stretch"


def render_markdown(summary: DataSummary) -> str:
    """Render reports/data_summary.md; identical input gives identical output."""
    commit = summary.source_commit or "unpinned"
    lines = [
        "# Data summary",
        "",
        f"Generated from StatsBomb open-data commit `{commit}` (gold `goals` table).",
        "",
        "## Headline",
        "",
        f"- **Total goals:** {summary.total_goals:,}",
        f"- **Goals with 360 data:** {summary.pct_with_360:.1f}%",
        f"- **Penalties:** {summary.pct_penalties:.1f}%",
        f"- **Matches:** {summary.n_matches:,}",
        f"- **Competitions:** {summary.n_competitions:,}",
        "",
        "## Goals per competition",
        "",
        "| Competition | Gender | Seasons | Matches | Goals | % 360 | % penalties |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    lines += [
        f"| {c.competition} | {c.competition_gender} | {c.seasons} | {c.matches:,} "
        f"| {c.goals:,} | {c.pct_360:.1f}% | {c.pct_penalty:.1f}% |"
        for c in summary.competitions
    ]
    relation = "<" if summary.non_goal_shots_in_v1 else ">="
    lines += [
        "",
        "## Scope decision",
        "",
        f"Rule: with fewer than {summary.threshold:,} goals, "
        "non-goal shots are added as dim background stars (not clustered, not searchable); "
        f"at {summary.threshold:,} goals or more they stay stretch.",
        "",
        f"{summary.total_goals:,} goals {relation} threshold {summary.threshold:,}: "
        f"**Non-goal shots: {_decision_text(summary)}.**",
        "",
    ]
    return "\n".join(lines)


def decision_line(summary: DataSummary, date: str) -> str:
    """One docs/decisions.md entry recording the conditional scope outcome."""
    return (
        f"- {date} · Non-goal shots · stretch → {_decision_text(summary)} · "
        f"{summary.total_goals} goals vs threshold {summary.threshold}"
    )


def write_summary(cfg: Config, goals_path: Path | None = None) -> DataSummary:
    """Read gold goals, write reports/data_summary.md and return the summary."""
    path = goals_path or io.layer_dir(cfg, "gold") / "goals.parquet"
    goals = io.read_table(path, Goal)
    summary = summarize(goals, cfg)
    out = cfg.resolve(cfg.paths.reports_dir) / SUMMARY_FILENAME
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(render_markdown(summary), encoding="utf-8")
    logger.info(
        "wrote %s: %s goals, non-goal shots %s",
        out,
        summary.total_goals,
        _decision_text(summary),
    )
    return summary

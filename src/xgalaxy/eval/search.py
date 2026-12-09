"""Search eval: do natural-language queries find goals with the right labels?

Each query in `paths.search_queries` names label filters that a correct result
must satisfy (all of them; a list value means any of those values). The query
is embedded with the semantic model, the goals are ranked by cosine against the
`export.search_view` vectors (what the site searches), and precision@k is the
share of the top k that pass the filters.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from pathlib import Path

import numpy as np
import polars as pl
import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator

from xgalaxy.embed.base import l2_normalize
from xgalaxy.eval.labels import LABELS

logger = logging.getLogger(__name__)

FilterValue = str | bool | list[str]


class SearchQuery(BaseModel):
    """One query and the labels every correct result has."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    query: str = Field(min_length=1)
    filters: dict[str, FilterValue] = Field(min_length=1)

    @field_validator("filters")
    @classmethod
    def _known_labels(cls, filters: dict[str, FilterValue]) -> dict[str, FilterValue]:
        unknown = sorted(set(filters) - set(LABELS))
        if unknown:
            raise ValueError(f"unknown label(s) {unknown}; expected some of {list(LABELS)}")
        return filters


class SearchQueryFile(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    queries: list[SearchQuery] = Field(min_length=1)


class QueryResult(BaseModel):
    """Precision of one query, with how many goals could satisfy it at all."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    query: str
    filters: str
    n_matching: int
    precision: float


def load_queries(path: Path) -> list[SearchQuery]:
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    return SearchQueryFile.model_validate(raw).queries


def describe_filters(filters: dict[str, FilterValue]) -> str:
    """`body_part=Head, play_pattern=From Corner`; lists read `a|b`."""
    parts = []
    for name, value in filters.items():
        if isinstance(value, list):
            text = "|".join(value)
        else:
            text = str(value).lower() if isinstance(value, bool) else value
        parts.append(f"{name}={text}")
    return ", ".join(parts)


def matches(labels: pl.DataFrame, filters: dict[str, FilterValue]) -> np.ndarray:
    """Boolean mask over `labels` rows that satisfy every filter."""
    mask = pl.lit(True)
    for name, value in filters.items():
        allowed = value if isinstance(value, list) else [value]
        mask = mask & pl.col(name).is_in(allowed)
    return labels.select(mask.alias("m"))["m"].to_numpy()


def top_k(
    query_vectors: np.ndarray, vectors: np.ndarray, goal_ids: Sequence[str], k: int
) -> np.ndarray:
    """(q, k) row indices of the most cosine-similar goals; ties break by goal id."""
    sims = query_vectors @ vectors.T
    id_rank = np.argsort(np.argsort(np.asarray(goal_ids)))
    # lexsort sorts by the last key first: similarity (descending), then goal id.
    return np.stack([np.lexsort((id_rank, -row))[:k] for row in sims])


def evaluate_search(
    queries: Sequence[SearchQuery],
    query_vectors: np.ndarray,
    labels: pl.DataFrame,
    goal_ids: Sequence[str],
    vectors: np.ndarray,
    k: int,
) -> list[QueryResult]:
    """Precision@k per query; `labels` rows must be aligned with `goal_ids`."""
    if labels["goal_id"].to_list() != list(goal_ids):
        raise ValueError("labels and search vectors must list the same goals in the same order")
    hits = top_k(l2_normalize(query_vectors.astype(np.float64)), vectors, goal_ids, k)
    results = []
    for query, row in zip(queries, hits, strict=True):
        ok = matches(labels, query.filters)
        n_matching = int(ok.sum())
        if n_matching < k:
            logger.warning("query %r: only %d goals match its filters", query.query, n_matching)
        results.append(
            QueryResult(
                query=query.query,
                filters=describe_filters(query.filters),
                n_matching=n_matching,
                precision=float(ok[row].mean()) if len(row) else 0.0,
            )
        )
    return results

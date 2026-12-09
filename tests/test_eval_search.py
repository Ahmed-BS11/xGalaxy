"""Search eval: query file validation, filters, ranking and precision@k."""

from __future__ import annotations

import numpy as np
import polars as pl
import pytest

from xgalaxy.config import REPO_ROOT
from xgalaxy.eval.search import (
    SearchQuery,
    describe_filters,
    evaluate_search,
    load_queries,
    matches,
    top_k,
)


def test_query_filters_must_name_labels():
    with pytest.raises(ValueError, match="unknown label"):
        SearchQuery(query="x", filters={"team": "Barcelona"})


def test_matches_and_describe_filters():
    labels = pl.DataFrame(
        {
            "technique": ["Volley", "Half Volley", "Normal"],
            "long_range": [True, True, True],
        }
    )
    filters = {"technique": ["Volley", "Half Volley"], "long_range": True}
    assert matches(labels, filters).tolist() == [True, True, False]
    assert describe_filters(filters) == "technique=Volley|Half Volley, long_range=true"
    assert describe_filters({"body_part": "Head"}) == "body_part=Head"


def test_top_k_breaks_ties_by_goal_id():
    vectors = np.array([[1.0, 0.0], [1.0, 0.0], [0.0, 1.0]])
    out = top_k(np.array([[1.0, 0.0]]), vectors, ["z", "a", "m"], 2)
    assert out.tolist() == [[1, 0]]


def test_evaluate_search_precision_and_alignment(caplog):
    labels = pl.DataFrame({"goal_id": ["a", "b", "c"], "header": [True, False, True]})
    vectors = np.eye(3)
    queries = [SearchQuery(query="header", filters={"header": True})]
    results = evaluate_search(
        queries, np.array([[1.0, 0, 0.5]]), labels, ["a", "b", "c"], vectors, 3
    )
    # Top 3 is every goal: a and c match, b does not.
    assert results[0].precision == pytest.approx(2 / 3)
    assert results[0].n_matching == 2
    assert "only 2 goals" in caplog.text
    with pytest.raises(ValueError, match="same order"):
        evaluate_search(queries, np.ones((1, 3)), labels, ["c", "b", "a"], vectors, 2)


def test_committed_queries_are_valid():
    queries = load_queries(REPO_ROOT / "eval" / "search_queries.yaml")
    assert len(queries) == 20
    assert len({q.query for q in queries}) == 20

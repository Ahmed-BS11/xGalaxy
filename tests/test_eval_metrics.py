"""Agreement@k, label priors and cluster NMI on toy arrays."""

from __future__ import annotations

import numpy as np
import polars as pl
import pytest

from xgalaxy.eval import metrics


def test_agreement_is_macro_averaged_over_values():
    codes = np.array([0, 0, 0, 1])
    # Goals 0-2 see each other (perfect); goal 3 sees only label-0 goals.
    nbrs = np.array([[1, 2], [0, 2], [0, 1], [0, 1]])
    # Value 0 scores 1.0, value 1 scores 0.0: macro 0.5 (micro would be 0.75).
    assert metrics.agreement_at_k(codes, nbrs) == pytest.approx(0.5)


def test_agreement_skips_missing_neighbours():
    codes = np.array([0, 0, 1])
    nbrs = np.array([[1, -1], [-1, -1], [2, -1]])
    # Goal 1 has no neighbours and is skipped; goal 2 sees itself (only in this toy).
    assert metrics.agreement_at_k(codes, nbrs) == pytest.approx(1.0)
    assert metrics.agreement_at_k(codes, np.full((3, 2), -1)) == 0.0


def test_random_agreement_is_the_leave_one_out_prior():
    codes = np.array([0, 0, 0, 1, 1])
    # value 0: 2/4, value 1: 1/4.
    assert metrics.random_agreement(codes) == pytest.approx((0.5 + 0.25) / 2)
    assert metrics.random_agreement(np.array([0])) == 0.0


def test_neighbour_matrix_reads_one_view_and_pads():
    nbrs = pl.DataFrame(
        {
            "goal_id": ["a", "a", "b", "a"],
            "view": ["geometry", "geometry", "geometry", "fused"],
            "rank": [0, 1, 0, 0],
            "neighbor_id": ["b", "zz", "a", "c"],
            "similarity": [0.9, 0.8, 0.9, 0.5],
        }
    )
    out = metrics.neighbour_matrix(nbrs, ["a", "b", "c"], "geometry", 2)
    assert out.tolist() == [[1, -1], [0, -1], [-1, -1]]


def test_encode_is_stable_across_types():
    assert metrics.encode(["b", "a", "b"]).tolist() == [1, 0, 1]
    assert metrics.encode([True, False]).tolist() == [1, 0]


def test_nmi_ignores_noise_and_shuffling_lowers_it():
    clusters = np.array([0, 0, 0, 1, 1, 1, -1, -1] * 5)
    codes = np.array([0, 0, 0, 1, 1, 1, 0, 1] * 5)
    assert metrics.cluster_nmi(clusters, codes) == pytest.approx(1.0)
    assert metrics.shuffled_nmi(clusters, codes, seed=42) < 0.5
    assert metrics.shuffled_nmi(clusters, codes, 42) == metrics.shuffled_nmi(clusters, codes, 42)
    assert metrics.noise_share(clusters) == pytest.approx(0.25)
    assert metrics.cluster_nmi(np.array([-1, -1]), np.array([0, 1])) == 0.0
    assert metrics.noise_share(np.array([], dtype=int)) == 0.0


def test_share_same_is_a_micro_share_over_chosen_rows():
    codes = np.array([0, 0, 0, 1])
    nbrs = np.array([[1, 2], [0, 3], [3, -1], [0, 1]])
    # Matches: row 0 2/2, row 1 1/2, row 2 0/1, row 3 0/2 -> 3 of 7.
    assert metrics.share_same(codes, nbrs) == pytest.approx(3 / 7)
    assert metrics.share_same(codes, nbrs, np.array([0, 1])) == pytest.approx(3 / 4)
    assert metrics.share_same(codes, np.full((4, 2), -1)) == 0.0


def test_random_share_is_the_leave_one_out_prior():
    codes = np.array([0, 0, 0, 1])
    # Rows of value 0 see 2 of 3 others alike; the row of value 1 sees none.
    assert metrics.random_share(codes) == pytest.approx((3 * 2 / 3) / 4)
    assert metrics.random_share(codes, np.array([3])) == 0.0
    assert metrics.random_share(codes, np.array([], dtype=np.int64)) == 0.0
    assert metrics.random_share(np.array([5])) == 0.0

import numpy as np
import pytest

from xgalaxy.config import load_config
from xgalaxy.embed.base import l2_normalize, write_embeddings
from xgalaxy.project import layout, stars
from xgalaxy.project.fuse import ViewMatrix, fuse, load_view
from xgalaxy.project.knn import cosine_knn, neighbor_similarities


@pytest.fixture
def cfg(tmp_path):
    return load_config(overrides={"paths.data_dir": str(tmp_path)})


# ---------------------------------------------------------------- fusion


def test_load_view_aligns_and_flags_missing_goals(cfg, caplog):
    write_embeddings(cfg, "geometry", ["b", "zz"], l2_normalize(np.array([[1.0, 1], [0, 1]])), "g")
    view = load_view(cfg, "geometry", ["a", "b", "c"])
    assert view is not None
    assert view.present.tolist() == [False, True, False]
    assert view.coverage == 1
    np.testing.assert_allclose(view.vectors[1], [2**-0.5, 2**-0.5], atol=1e-6)
    assert not view.vectors[0].any()
    assert "not in gold" in caplog.text


def test_load_view_missing_file_is_none(cfg):
    assert load_view(cfg, "semantic_masked", ["a"]) is None


def test_load_view_empty_file_is_none(cfg):
    write_embeddings(cfg, "geometry", [], np.zeros((0, 2)), "g")
    assert load_view(cfg, "geometry", ["a"]) is None


def _view(name, vectors, present=None):
    vectors = np.asarray(vectors, dtype=np.float32)
    present = np.ones(len(vectors), bool) if present is None else np.asarray(present)
    return ViewMatrix(name, vectors, present)


def test_fuse_weights_blocks_and_renormalizes():
    geo = _view("geometry", [[1.0, 0.0], [0.0, 1.0]])
    sem = _view("semantic_masked", [[1.0, 0.0, 0.0], [0.0, 0.0, 0.0]], [True, False])
    weights = {"geometry": 0.6, "semantic_masked": 0.4}
    fused = fuse({"geometry": geo, "semantic_masked": sem}, weights)
    assert fused.shape == (2, 5)
    np.testing.assert_allclose(np.linalg.norm(fused, axis=1), 1.0, atol=1e-6)
    # Goal 0: geometry block 0.6 and semantic block 0.4 before re-normalizing.
    np.testing.assert_allclose(fused[0, 0] / fused[0, 2], 0.6 / 0.4, rtol=1e-6)
    # Goal 1 has no semantic vector: zero block, so it is pure geometry.
    np.testing.assert_allclose(fused[1], [0, 1, 0, 0, 0], atol=1e-6)


def test_fuse_missing_and_zero_weight_views(caplog):
    geo = _view("geometry", [[3.0, 4.0]])
    fused = fuse(
        {"geometry": geo, "semantic_masked": None, "visual": None},
        {"geometry": 0.6, "semantic_masked": 0.4, "visual": 0.0},
    )
    np.testing.assert_allclose(fused, [[0.6, 0.8]], atol=1e-6)
    assert "semantic_masked is missing" in caplog.text
    assert "visual" not in caplog.text


def test_fuse_without_any_view_fails():
    with pytest.raises(ValueError, match="no view"):
        fuse({"geometry": None}, {"geometry": 1.0})


# ---------------------------------------------------------------- kNN


def test_cosine_knn_order_self_exclusion_and_ties():
    v = l2_normalize(np.array([[1.0, 0.0], [1.0, 0.1], [0.0, 1.0], [1.0, 0.1]]))
    nbrs = cosine_knn(v, 2)
    assert nbrs.shape == (4, 2)
    assert nbrs[0].tolist() == [1, 3]  # tie between 1 and 3: lower row first
    assert nbrs[1].tolist() == [3, 0]
    assert all(i not in row for i, row in enumerate(nbrs.tolist()))
    sims = neighbor_similarities(v, nbrs)
    assert np.all(np.diff(sims, axis=1) <= 1e-12)


def test_cosine_knn_respects_present_and_clamps_k():
    v = l2_normalize(np.eye(3))
    nbrs = cosine_knn(v, 10, np.array([True, False, True]))
    assert nbrs.shape == (3, 1)
    assert nbrs[:, 0].tolist() == [2, -1, 0]
    assert np.isnan(neighbor_similarities(v, nbrs)[1, 0])
    assert cosine_knn(v, 5, np.array([True, False, False])).shape == (3, 0)


# ---------------------------------------------------------------- layout


def test_scale_to_sphere():
    pts = layout.scale_to_sphere(np.array([[0.0, 0, 0], [2, 0, 0], [4, 0, 0]]), 100)
    np.testing.assert_allclose(pts.mean(axis=0), 0, atol=1e-9)
    assert np.isclose(np.linalg.norm(pts, axis=1).max(), 100)
    assert layout.scale_to_sphere(np.zeros((0, 3)), 100).shape == (0, 3)
    np.testing.assert_array_equal(layout.scale_to_sphere(np.ones((2, 3)), 100), 0)


def test_umap_embed_tiny_inputs():
    assert layout.umap_embed(np.ones((2, 4)), 3, 30, 0.1, "cosine", 42, True).shape == (2, 3)
    x = l2_normalize(np.random.default_rng(0).normal(size=(6, 8)))
    a = layout.umap_embed(x, 10, 30, 0.0, "cosine", 42, True)
    b = layout.umap_embed(x, 10, 30, 0.0, "cosine", 42, True)
    assert a.shape == (6, 10)
    np.testing.assert_array_equal(a, b)


def test_cluster_too_few_goals_is_all_noise(cfg):
    labels = layout.cluster(cfg, np.ones((5, 4)))
    assert labels.tolist() == [-1] * 5


def test_relabel_by_size():
    labels = np.array([3, 3, -1, 0, 7, 7, 7, 0, 0])
    assert layout.relabel_by_size(labels).tolist() == [2, 2, -1, 0, 1, 1, 1, 0, 0]


# ---------------------------------------------------------------- stars


def test_star_brightness_and_size(cfg):
    b = stars.brightness(np.array([0.0, 0.5, 0.99, 1.2]), cfg.stars)
    np.testing.assert_allclose(b, [1.0, 0.5, cfg.stars.min_brightness, cfg.stars.min_brightness])
    s = stars.size(["Regular Season", "Quarter-finals", "Final"], cfg.stars)
    assert s.tolist() == [1.0, cfg.stars.knockout_size, cfg.stars.final_size]

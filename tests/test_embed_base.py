import numpy as np
import pytest

from xgalaxy.config import load_config
from xgalaxy.embed.base import (
    View,
    VisualView,
    embeddings_path,
    l2_normalize,
    read_embeddings,
    write_embeddings,
)


@pytest.fixture
def cfg(tmp_path):
    return load_config(overrides={"paths.data_dir": str(tmp_path)})


def test_roundtrip(cfg):
    vectors = l2_normalize(np.array([[3.0, 4.0], [1.0, 0.0]]))
    path = write_embeddings(cfg, "geometry", ["a", "b"], vectors, "g1")
    assert path == embeddings_path(cfg, "geometry")
    ids, matrix = read_embeddings(cfg, "geometry")
    assert ids == ["a", "b"]
    assert matrix.dtype == np.float32
    np.testing.assert_allclose(matrix, vectors, atol=1e-6)


def test_empty_view_roundtrip(cfg):
    write_embeddings(cfg, "geometry", [], np.zeros((0, 4)), "g1")
    ids, matrix = read_embeddings(cfg, "geometry")
    assert ids == []
    assert matrix.shape == (0, 0)


@pytest.mark.parametrize(
    ("ids", "vectors", "message"),
    [
        (["a"], np.array([[1.0, 0.0], [0.0, 1.0]]), "ids but vectors"),
        (["a", "a"], np.eye(2), "duplicate"),
        (["a", "b"], np.array([[2.0, 0.0], [0.0, 1.0]]), "not L2-normalized"),
    ],
)
def test_invalid_vectors_are_rejected(cfg, ids, vectors, message):
    with pytest.raises(ValueError, match=message):
        write_embeddings(cfg, "geometry", ids, vectors, "g1")


def test_l2_normalize_keeps_zero_rows():
    out = l2_normalize(np.array([[0.0, 0.0], [0.0, 2.0]]))
    np.testing.assert_array_equal(out, [[0.0, 0.0], [0.0, 1.0]])


def test_visual_view_is_a_view_without_vectors():
    view = VisualView()
    assert isinstance(view, View)
    view.fit(None)
    assert view.embed(["a"]) is None

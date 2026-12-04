import numpy as np
import pytest

from xgalaxy.export import contract as c


def test_points_roundtrip_is_little_endian_float32():
    xyz = np.array([[1.0, -2.5, 3.25], [0.0, 100.0, -100.0]])
    data = c.pack_points(xyz)
    assert len(data) == 2 * 3 * 4
    assert data[:4] == np.float32(1.0).astype("<f4").tobytes()
    np.testing.assert_array_equal(c.unpack_points(data), xyz.astype(np.float32))


def test_points_shape_is_checked():
    with pytest.raises(ValueError, match="must be"):
        c.pack_points(np.zeros((3, 2)))


def test_attrs_roundtrip_and_layout():
    cluster = np.array([0, -1, 7])
    brightness = np.array([1.0, 0.05, 0.5])
    size = np.array([1.0, 1.25, 1.5])
    data = c.pack_attrs(cluster, brightness, size)
    assert len(data) == 12
    # Uint16 block first: noise is 0xFFFF
    assert data[2:4] == b"\xff\xff"
    got_c, got_b, got_s = c.unpack_attrs(data)
    np.testing.assert_array_equal(got_c, cluster)
    np.testing.assert_allclose(got_b, brightness, atol=1 / 255)
    np.testing.assert_allclose(got_s, size, atol=0.01)


@pytest.mark.parametrize(
    ("cluster", "brightness", "size"),
    [
        (np.array([0, 1]), np.array([1.0]), np.array([1.0, 1.0])),
        (np.array([-2]), np.array([1.0]), np.array([1.0])),
        (np.array([70000]), np.array([1.0]), np.array([1.0])),
    ],
)
def test_attrs_rejects_bad_input(cluster, brightness, size):
    with pytest.raises(ValueError):
        c.pack_attrs(cluster, brightness, size)


def test_unpack_attrs_rejects_truncated_data():
    with pytest.raises(ValueError, match="multiple of 4"):
        c.unpack_attrs(b"\x00" * 5)


def test_quantize_rows_preserves_cosine():
    rng = np.random.default_rng(0)
    v = rng.normal(size=(20, 64))
    v /= np.linalg.norm(v, axis=1, keepdims=True)
    v[3] = 0.0
    q, scales = c.quantize_rows(v)
    assert q.dtype == np.int8 and scales.dtype == np.float32
    assert scales[3] == 1.0 and not q[3].any()
    query = v[0]
    approx = scales * (q.astype(np.float64) @ query)
    np.testing.assert_allclose(approx, v @ query, atol=0.02)


def test_shard_name():
    assert c.shard_name(3) == "goals/0003.json"

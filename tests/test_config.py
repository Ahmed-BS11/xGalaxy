import pytest
from pydantic import ValidationError

from xgalaxy.config import DEFAULT_CONFIG_PATH, load_config, parse_overrides


def test_default_config_loads():
    cfg = load_config()
    assert cfg.seed == 42
    assert cfg.neighbors.k == 10
    assert cfg.semantic.embedding_model == "jinaai/jina-embeddings-v2-base-en"
    assert cfg.extraction.exclude_periods == [5]


def test_fusion_weights_sum_to_one():
    weights = load_config().fusion.weights
    assert sum(weights.values()) == pytest.approx(1.0)


def test_override_applies_and_casts():
    cfg = load_config(overrides=parse_overrides(["neighbors.k=20", "layout.min_dist=0.25"]))
    assert cfg.neighbors.k == 20
    assert cfg.layout.min_dist == pytest.approx(0.25)


def test_unknown_override_key_rejected():
    with pytest.raises(KeyError):
        load_config(overrides={"neighbors.kk": "3"})


def test_bad_override_format_rejected():
    with pytest.raises(ValueError):
        parse_overrides(["neighbors.k"])


def test_unknown_yaml_field_rejected(tmp_path):
    bad = tmp_path / "bad.yaml"
    bad.write_text(DEFAULT_CONFIG_PATH.read_text() + "\nunexpected: 1\n")
    with pytest.raises(ValidationError):
        load_config(bad)


def test_paths_resolve_against_repo_root():
    cfg = load_config()
    assert cfg.resolve(cfg.paths.data_dir).name == "data"
    assert cfg.resolve(cfg.paths.data_dir).is_absolute()

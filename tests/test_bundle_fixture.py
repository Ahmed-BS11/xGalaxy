"""The committed bundle fixture (tests/fixtures/bundle) obeys the contract and is current."""

import hashlib

import pytest

from bundle_fixture import COMMITTED_BUNDLE, build_fixture_bundle
from xgalaxy.export import contract as c

# Files in the fixture folder that are not part of the bundle.
NOT_BUNDLE = {"README.md"}


def _files(folder):
    return {
        str(p.relative_to(folder)): p.read_bytes()
        for p in sorted(folder.rglob("*"))
        if p.is_file() and p.name not in NOT_BUNDLE
    }


@pytest.fixture(scope="module")
def committed():
    return _files(COMMITTED_BUNDLE)


def test_committed_bundle_validates(committed):
    manifest = c.Manifest.model_validate_json(committed[c.MANIFEST])
    entries = manifest.initial + manifest.lazy
    assert set(committed) == {e.path for e in entries} | {c.MANIFEST}
    for entry in entries:
        assert hashlib.sha256(committed[entry.path]).hexdigest() == entry.sha256
    meta = c.Meta.model_validate_json(committed[c.META])
    assert meta.n_goals == 7 and meta.constellations
    c.Neighbors.model_validate_json(committed[c.NEIGHBORS])
    c.Names.model_validate_json(committed[c.NAMES])
    for s in range(manifest.n_shards):
        c.GoalShard.model_validate_json(committed[c.shard_name(s)])
    c.SearchScale.model_validate_json(committed[c.SEARCH_SCALE])
    c.SearchIds.model_validate_json(committed[c.SEARCH_IDS])
    assert c.Highlights.model_validate_json(committed[c.HIGHLIGHTS]).highlights
    assert sum(len(d) for d in committed.values()) < 1_000_000


def test_committed_bundle_is_current(committed, tmp_path):
    """Same files and goals as a fresh build: regenerate it when this fails.

    Not compared byte for byte: UMAP floats may differ across CPUs and BLAS builds.
    """
    fresh = _files(build_fixture_bundle(tmp_path / "work", tmp_path / "bundle"))
    assert set(fresh) == set(committed)
    old = c.Meta.model_validate_json(committed[c.META])
    new = c.Meta.model_validate_json(fresh[c.META])
    assert sorted(old.goal_ids) == sorted(new.goal_ids)
    assert old.vocab == new.vocab
    old_m = c.Manifest.model_validate_json(committed[c.MANIFEST])
    new_m = c.Manifest.model_validate_json(fresh[c.MANIFEST])
    assert (old_m.contract, old_m.goal_shard_size) == (new_m.contract, new_m.goal_shard_size)
    for name in (c.NAMES, c.SEARCH_SCALE):
        assert fresh[name] == committed[name], f"{name} changed: regenerate the fixture"

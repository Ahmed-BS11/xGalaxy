"""Ingest stage: fixture folder -> bronze, idempotency, and git command construction."""

import errno
import json
import subprocess
from pathlib import Path

import pytest

from xgalaxy.config import load_config
from xgalaxy.ingest import BronzeManifest, CloneError, ensure_clone, ingest
from xgalaxy.ingest import bronze as bronze_mod
from xgalaxy.ingest import clone as clone_mod
from xgalaxy.transform import raw
from xgalaxy.transform.io import layer_dir

FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"


@pytest.fixture
def cfg(tmp_path):
    return load_config(overrides={"paths.data_dir": str(tmp_path / "data")})


def _bronze_files(bronze: Path) -> dict[str, tuple[int, int, int]]:
    return {
        str(p.relative_to(bronze)): (p.stat().st_ino, p.stat().st_size, p.stat().st_mtime_ns)
        for p in sorted(bronze.rglob("*"))
        if p.is_file()
    }


def _sizes(paths) -> int:
    return sum(p.stat().st_size for p in paths)


def test_ingest_fixture_layout_and_manifest(cfg):
    manifest = ingest(cfg, source_dir=FIXTURE)
    bronze = layer_dir(cfg, "bronze")

    assert len(list((bronze / "events").glob("*.json"))) == 3
    assert len(list((bronze / "lineups").glob("*.json"))) == 3
    assert len(list((bronze / "three-sixty").glob("*.json"))) == 2
    assert len(list((bronze / "matches").glob("*/*.json"))) == 3
    assert not (bronze / "README.md").exists()
    for src in FIXTURE.rglob("*.json"):
        assert (bronze / src.relative_to(FIXTURE)).read_bytes() == src.read_bytes()

    assert manifest.source == "local"
    assert manifest.commit is None
    assert manifest.source_path == str(FIXTURE.resolve())
    assert manifest.folders["events"].files == 3
    assert manifest.folders["lineups"].files == 3
    assert manifest.folders["three-sixty"].files == 2
    assert manifest.folders["matches"].files == 3
    assert manifest.folders["competitions.json"].files == 1
    for folder in ("events", "lineups", "three-sixty", "matches"):
        assert manifest.folders[folder].bytes == _sizes((FIXTURE / folder).rglob("*.json"))
    assert manifest.total_files == 12
    assert manifest.total_bytes == _sizes(FIXTURE.rglob("*.json"))

    on_disk = BronzeManifest.model_validate_json((bronze / "_manifest.json").read_text())
    assert on_disk == manifest
    # Bronze is readable by the same raw reader as the fixtures.
    assert len(list(raw.iter_matches(bronze))) == 3


def test_ingest_is_idempotent(cfg):
    first = ingest(cfg, source_dir=FIXTURE)
    bronze = layer_dir(cfg, "bronze")
    before = _bronze_files(bronze)
    manifest_text = (bronze / "_manifest.json").read_text()

    second = ingest(cfg, source_dir=FIXTURE)

    assert second == first
    assert _bronze_files(bronze) == before
    assert (bronze / "_manifest.json").read_text() == manifest_text


def test_ingest_force_rebuilds(cfg, monkeypatch):
    # Force the copy fallback (as across filesystems) so a rewrite gives new inodes.
    def no_link(src, dst):
        raise OSError(errno.EXDEV, "cross-device link")

    monkeypatch.setattr(bronze_mod.os, "link", no_link)
    first = ingest(cfg, source_dir=FIXTURE)
    bronze = layer_dir(cfg, "bronze")
    before = _bronze_files(bronze)

    forced = ingest(cfg, force=True, source_dir=FIXTURE)

    assert forced.same_content(first)
    assert forced.created_at >= first.created_at
    after = _bronze_files(bronze)
    assert after.keys() == before.keys()
    # Every data file was replaced (new inode), not left in place.
    data_files = [k for k in before if k != "_manifest.json"]
    assert all(after[k][0] != before[k][0] for k in data_files)
    for src in FIXTURE.rglob("*.json"):
        assert (bronze / src.relative_to(FIXTURE)).read_bytes() == src.read_bytes()


def test_ingest_force_with_hardlinks_leaves_no_tmp(cfg):
    ingest(cfg, source_dir=FIXTURE)
    ingest(cfg, force=True, source_dir=FIXTURE)
    bronze = layer_dir(cfg, "bronze")
    assert not list(bronze.rglob("*.tmp"))
    for src in FIXTURE.rglob("*.json"):
        assert (bronze / src.relative_to(FIXTURE)).read_bytes() == src.read_bytes()


def test_ingest_replaces_changed_file(cfg, tmp_path):
    src = tmp_path / "src"
    for p in FIXTURE.rglob("*.json"):
        dst = src / p.relative_to(FIXTURE)
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(p.read_bytes())
    first = ingest(cfg, source_dir=src)

    comp = src / "competitions.json"
    comp.write_text(json.dumps(json.loads(comp.read_text())[:1]))
    second = ingest(cfg, source_dir=src)

    bronze = layer_dir(cfg, "bronze")
    assert (bronze / "competitions.json").read_bytes() == comp.read_bytes()
    assert second.folders["competitions.json"].bytes == comp.stat().st_size
    assert second.total_bytes != first.total_bytes


def test_ingest_rejects_wrong_layout(cfg, tmp_path):
    with pytest.raises(FileNotFoundError):
        ingest(cfg, source_dir=tmp_path)


# --- git path: commands only, never the network -------------------------------------------


def test_clone_command_construction(tmp_path):
    dest = tmp_path / "open-data"
    init = clone_mod.init_commands("https://example.invalid/r.git", ["data/events"], dest)
    assert init == [
        ["git", "init", "--quiet", str(dest)],
        ["git", "-C", str(dest), "remote", "add", "origin", "https://example.invalid/r.git"],
        ["git", "-C", str(dest), "sparse-checkout", "set", "--no-cone", "data/events"],
    ]
    fetch = clone_mod.fetch_commands("abc123", dest)
    assert fetch[0] == [
        "git", "-C", str(dest), "fetch", "--quiet", "--depth", "1",
        "--filter=blob:none", "origin", "abc123",
    ]  # fmt: skip
    assert fetch[1][-1] == "FETCH_HEAD"
    assert clone_mod.fetch_commands(None, dest)[0][-1] == "HEAD"


class _FakeGit:
    """Stands in for subprocess.run; records commands and fakes `rev-parse HEAD`."""

    def __init__(self, head: str, existing: bool = False) -> None:
        self.head = head
        self.existing = existing
        self.calls: list[list[str]] = []

    def __call__(self, cmd, **kwargs):
        assert isinstance(cmd, list)
        assert not kwargs.get("shell")
        self.calls.append(cmd)
        if cmd[:2] == ["git", "init"]:
            (Path(cmd[-1]) / ".git").mkdir(parents=True)
        if "rev-parse" in cmd:
            if not self.existing and not any("checkout" in c for c in self.calls):
                return subprocess.CompletedProcess(cmd, 128, "", "no HEAD")
            return subprocess.CompletedProcess(cmd, 0, self.head + "\n", "")
        return subprocess.CompletedProcess(cmd, 0, "", "")


def _git_cfg(tmp_path, commit: str = "deadbeef"):
    return load_config(
        overrides={
            "paths.data_dir": str(tmp_path / "data"),
            "source.clone_dir": str(tmp_path / "clone"),
            "source.commit": commit,
        }
    )


def test_ensure_clone_fresh(monkeypatch, tmp_path):
    cfg = _git_cfg(tmp_path)
    fake = _FakeGit(head="deadbeef")
    monkeypatch.setattr(clone_mod.subprocess, "run", fake)

    dest, sha = ensure_clone(cfg)

    assert dest == tmp_path / "clone"
    assert sha == "deadbeef"
    verbs = [c[1] if c[1] != "-C" else c[3] for c in fake.calls]
    assert verbs == ["init", "remote", "sparse-checkout", "fetch", "checkout", "rev-parse"]
    assert "deadbeef" in fake.calls[3]


def test_ensure_clone_reuses_pinned_commit(monkeypatch, tmp_path):
    cfg = _git_cfg(tmp_path)
    (tmp_path / "clone" / ".git").mkdir(parents=True)
    fake = _FakeGit(head="deadbeef", existing=True)
    monkeypatch.setattr(clone_mod.subprocess, "run", fake)

    ensure_clone(cfg)

    assert not any("fetch" in c for c in fake.calls)


def test_ensure_clone_wrong_commit_raises(monkeypatch, tmp_path):
    cfg = _git_cfg(tmp_path)
    monkeypatch.setattr(clone_mod.subprocess, "run", _FakeGit(head="cafebabe"))
    with pytest.raises(CloneError):
        ensure_clone(cfg)


def test_ingest_git_source_uses_clone_data(monkeypatch, tmp_path):
    cfg = _git_cfg(tmp_path)
    # A fake clone whose data/ is the fixture folder.
    clone = tmp_path / "fakeclone"
    clone.mkdir()
    (clone / "data").symlink_to(FIXTURE)
    monkeypatch.setattr("xgalaxy.ingest.bronze.ensure_clone", lambda _cfg: (clone, "deadbeef"))

    manifest = ingest(cfg)

    assert manifest.source == "git"
    assert manifest.commit == "deadbeef"
    assert manifest.folders["events"].files == 3

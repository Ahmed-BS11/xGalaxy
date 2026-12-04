"""Mirror raw StatsBomb JSON into data/bronze/ and record where it came from.

Bronze is the raw JSON, byte for byte, in the open-data layout
(competitions.json, matches/, events/, lineups/, three-sixty/), plus a
`_manifest.json` naming the source commit. Files are hardlinked when the source
sits on the same filesystem because the real data is several GB; otherwise
they are copied. Unchanged files are skipped, so a rerun is cheap and leaves
both the files and the manifest untouched.
"""

from __future__ import annotations

import datetime as dt
import errno
import logging
import os
import shutil
from collections.abc import Iterator
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, ValidationError

from xgalaxy.config import Config
from xgalaxy.ingest.clone import ensure_clone
from xgalaxy.transform.io import layer_dir

logger = logging.getLogger(__name__)

MANIFEST_NAME = "_manifest.json"
COMPETITIONS_FILE = "competitions.json"
# Folders copied from the source root; anything else there (README, images) is ignored.
BRONZE_FOLDERS: tuple[str, ...] = ("matches", "events", "lineups", "three-sixty")

# Errors that mean "hardlinks are not possible here", so we copy instead.
_NO_LINK_ERRNOS = {errno.EXDEV, errno.EPERM, errno.EACCES, errno.EMLINK, errno.ENOTSUP}


class FolderStats(BaseModel):
    """Number of files and their total size for one bronze entry."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    files: int
    bytes: int


class BronzeManifest(BaseModel):
    """Contents of `bronze/_manifest.json`."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    source: Literal["git", "local"]
    commit: str | None
    source_path: str
    created_at: dt.datetime
    folders: dict[str, FolderStats]
    total_files: int
    total_bytes: int

    def same_content(self, other: BronzeManifest) -> bool:
        """Equal apart from `created_at`."""
        return self.model_dump(exclude={"created_at"}) == other.model_dump(exclude={"created_at"})


def _source_files(root: Path) -> Iterator[tuple[str, Path]]:
    """(bronze entry name, file) pairs to mirror, in a stable order."""
    competitions = root / COMPETITIONS_FILE
    if not competitions.is_file():
        raise FileNotFoundError(f"{competitions} not found; is {root} an open-data/data folder?")
    yield COMPETITIONS_FILE, competitions
    for folder in BRONZE_FOLDERS:
        base = root / folder
        if not base.is_dir():
            # three-sixty only exists for some competitions; an empty entry is fine.
            logger.warning("Source folder %s is missing", base)
            continue
        for path in sorted(base.rglob("*.json")):
            yield folder, path


def _unchanged(src: Path, dst: Path) -> bool:
    if not dst.is_file():
        return False
    s, d = src.stat(), dst.stat()
    # A hardlink shares the inode; a copy2 copy keeps size and mtime.
    return (s.st_ino == d.st_ino and s.st_dev == d.st_dev) or (
        s.st_size == d.st_size and s.st_mtime_ns == d.st_mtime_ns
    )


def _place(src: Path, dst: Path) -> None:
    """Hardlink src to dst, falling back to a copy that keeps the mtime."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name(dst.name + ".tmp")
    tmp.unlink(missing_ok=True)
    try:
        os.link(src, tmp)
    except OSError as exc:
        if exc.errno not in _NO_LINK_ERRNOS:
            raise
        shutil.copy2(src, tmp)
    if dst.exists() and os.path.samefile(tmp, dst):
        # Already a hardlink to this very file: rename(2) would be a silent no-op
        # and leave tmp behind, so just drop tmp.
        tmp.unlink()
        return
    # Write-then-rename so an interrupted ingest never leaves a half-written file.
    os.replace(tmp, dst)


def _read_manifest(path: Path) -> BronzeManifest | None:
    if not path.is_file():
        return None
    try:
        return BronzeManifest.model_validate_json(path.read_text(encoding="utf-8"))
    except ValidationError:
        logger.warning("Ignoring unreadable manifest %s", path)
        return None


def mirror(
    source_root: Path,
    bronze: Path,
    *,
    source: Literal["git", "local"],
    commit: str | None,
    force: bool = False,
) -> BronzeManifest:
    """Mirror `source_root` into `bronze` and write the manifest."""
    stats: dict[str, list[int]] = {COMPETITIONS_FILE: [0, 0]}
    stats.update({folder: [0, 0] for folder in BRONZE_FOLDERS})
    written = 0
    for entry, src in _source_files(source_root):
        dst = bronze / src.relative_to(source_root)
        if force or not _unchanged(src, dst):
            _place(src, dst)
            written += 1
        stats[entry][0] += 1
        stats[entry][1] += src.stat().st_size

    folders = {name: FolderStats(files=n, bytes=b) for name, (n, b) in stats.items()}
    manifest = BronzeManifest(
        source=source,
        commit=commit,
        source_path=str(source_root.resolve()),
        created_at=dt.datetime.now(dt.UTC),
        folders=folders,
        total_files=sum(f.files for f in folders.values()),
        total_bytes=sum(f.bytes for f in folders.values()),
    )

    manifest_path = bronze / MANIFEST_NAME
    previous = _read_manifest(manifest_path)
    if not force and written == 0 and previous is not None and previous.same_content(manifest):
        # Keep created_at stable so an idle rerun changes nothing on disk.
        logger.info("Bronze at %s is up to date (%d files)", bronze, manifest.total_files)
        return previous

    bronze.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(manifest.model_dump_json(indent=2) + "\n", encoding="utf-8")
    logger.info(
        "Bronze at %s: %d files (%d updated), %.1f MB",
        bronze,
        manifest.total_files,
        written,
        manifest.total_bytes / 1e6,
    )
    return manifest


def ingest(cfg: Config, force: bool = False, source_dir: Path | None = None) -> BronzeManifest:
    """Fill data/bronze/ from the pinned git clone, or from `source_dir` when given.

    `source_dir` is a folder laid out like open-data/data/ (e.g. the test
    fixtures); it skips git and the network entirely.
    """
    bronze = layer_dir(cfg, "bronze")
    if source_dir is not None:
        return mirror(source_dir, bronze, source="local", commit=None, force=force)
    clone, sha = ensure_clone(cfg)
    return mirror(clone / "data", bronze, source="git", commit=sha, force=force)

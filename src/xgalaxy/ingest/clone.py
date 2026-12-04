"""Sparse, shallow clone of StatsBomb open-data pinned to one commit.

The full repository is many GB of JSON, so we fetch a single commit with
`--depth 1` and only check out the paths listed in `source.sparse_paths`.
No `--filter=blob:none`: with it, checkout asks the server for thousands of blobs in
one batch, which GitHub serves extremely slowly (it stalled for 20+ minutes), while a
plain shallow fetch streams one pack. Pinning the commit keeps every rebuild of
the galaxy reproducible; the sha ends up in `bronze/_manifest.json`.
"""

from __future__ import annotations

import logging
import subprocess
from pathlib import Path

from xgalaxy.config import Config

logger = logging.getLogger(__name__)

# Fetched when `source.commit` is null: the remote default branch tip.
_DEFAULT_REF = "HEAD"


class CloneError(RuntimeError):
    """A git command failed or the clone ended up at the wrong commit."""


def _git(dest: Path, *args: str) -> list[str]:
    # `-C dest` instead of cwd= so each command is a self-contained arg list
    # that tests can compare verbatim.
    return ["git", "-C", str(dest), *args]


def init_commands(repo_url: str, sparse_paths: list[str], dest: Path) -> list[list[str]]:
    """Commands that turn an empty folder into a sparse checkout of `repo_url`."""
    return [
        ["git", "init", "--quiet", str(dest)],
        _git(dest, "remote", "add", "origin", repo_url),
        # --no-cone accepts file paths (data/competitions.json), not just folders.
        _git(dest, "sparse-checkout", "set", "--no-cone", *sparse_paths),
    ]


def fetch_commands(commit: str | None, dest: Path) -> list[list[str]]:
    """Commands that fetch one commit as a single shallow pack and check it out."""
    ref = commit or _DEFAULT_REF
    return [
        _git(dest, "fetch", "--quiet", "--depth", "1", "origin", ref),
        _git(dest, "checkout", "--quiet", "--detach", "FETCH_HEAD"),
    ]


def _run(cmd: list[str]) -> str:
    logger.debug("Running %s", " ".join(cmd))
    result = subprocess.run(cmd, check=False, capture_output=True, text=True)
    if result.returncode != 0:
        raise CloneError(f"{' '.join(cmd)} failed ({result.returncode}): {result.stderr.strip()}")
    return result.stdout.strip()


def head_commit(dest: Path) -> str | None:
    """The checked-out sha of the clone, or None when there is no usable clone."""
    if not (dest / ".git").exists():
        return None
    try:
        return _run(_git(dest, "rev-parse", "HEAD"))
    except CloneError:
        # Initialised but never checked out (e.g. an interrupted first fetch).
        return None


def ensure_clone(cfg: Config) -> tuple[Path, str]:
    """Make sure the pinned clone exists; return (clone dir, checked-out sha)."""
    src = cfg.source
    dest = cfg.resolve(src.clone_dir)
    current = head_commit(dest)
    if current is not None and src.commit is not None and current == src.commit:
        logger.info("Reusing clone at %s (commit %s)", dest, current)
        # Re-apply the sparse paths: cheap, and picks up config edits.
        _run(_git(dest, "sparse-checkout", "set", "--no-cone", *src.sparse_paths))
        return dest, current

    if not (dest / ".git").exists():
        logger.info("Cloning %s into %s", src.repo_url, dest)
        dest.mkdir(parents=True, exist_ok=True)
        for cmd in init_commands(src.repo_url, src.sparse_paths, dest):
            _run(cmd)
    else:
        logger.info("Updating clone at %s to %s", dest, src.commit or _DEFAULT_REF)
        _run(_git(dest, "sparse-checkout", "set", "--no-cone", *src.sparse_paths))

    for cmd in fetch_commands(src.commit, dest):
        _run(cmd)

    head = _run(_git(dest, "rev-parse", "HEAD"))
    if src.commit is not None and head != src.commit:
        raise CloneError(f"Clone at {dest} is at {head}, expected {src.commit}")
    return dest, head

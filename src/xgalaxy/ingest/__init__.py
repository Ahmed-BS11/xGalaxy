"""Ingest stage: StatsBomb open-data (pinned git clone or a local folder) -> data/bronze/."""

from __future__ import annotations

from xgalaxy.ingest.bronze import BronzeManifest, FolderStats, ingest, mirror
from xgalaxy.ingest.clone import CloneError, ensure_clone

__all__ = ["BronzeManifest", "CloneError", "FolderStats", "ensure_clone", "ingest", "mirror"]

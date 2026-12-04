"""Read raw StatsBomb JSON from a folder laid out like `open-data/data/`.

Both data/bronze/ and tests/fixtures/statsbomb/ use this layout:
competitions.json, matches/{competition_id}/{season_id}.json, events/{match_id}.json,
lineups/{match_id}.json and, when the match has it, three-sixty/{match_id}.json.
Raw dicts stay raw here; silver and gold decide what to keep.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

RawEvent = dict[str, Any]
RawMatch = dict[str, Any]


def _load(path: Path) -> Any:
    with path.open(encoding="utf-8") as f:
        return json.load(f)


def load_competitions(root: Path) -> list[dict[str, Any]]:
    return list(_load(root / "competitions.json"))


def iter_matches(root: Path) -> Iterator[RawMatch]:
    """Every match row that also has an events file, in a stable order."""
    for path in sorted((root / "matches").glob("*/*.json")):
        for match in sorted(_load(path), key=lambda m: m["match_id"]):
            if (root / "events" / f"{match['match_id']}.json").exists():
                yield match


def load_events(root: Path, match_id: int) -> list[RawEvent]:
    """Events of one match, sorted by index."""
    return sorted(_load(root / "events" / f"{match_id}.json"), key=lambda e: e["index"])


def load_three_sixty(root: Path, match_id: int) -> dict[str, dict[str, Any]] | None:
    """360 frames keyed by event uuid, or None when the match has no 360 data."""
    path = root / "three-sixty" / f"{match_id}.json"
    if not path.exists():
        return None
    return {frame["event_uuid"]: frame for frame in _load(path)}


def timestamp_seconds(timestamp: str) -> float:
    """'HH:MM:SS.mmm' (time since the period started) to seconds."""
    hours, minutes, seconds = timestamp.split(":")
    return int(hours) * 3600 + int(minutes) * 60 + float(seconds)

"""Read raw StatsBomb JSON from a folder laid out like `open-data/data/`.

Both data/bronze/ and tests/fixtures/statsbomb/ use this layout:
competitions.json, matches/{competition_id}/{season_id}.json, events/{match_id}.json,
lineups/{match_id}.json and, when the match has it, three-sixty/{match_id}.json.
Raw dicts stay raw here; silver and gold decide what to keep.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Collection, Iterator
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

RawEvent = dict[str, Any]
RawMatch = dict[str, Any]


def _load(path: Path) -> Any:
    with path.open(encoding="utf-8") as f:
        return json.load(f)


def load_competitions(root: Path) -> list[dict[str, Any]]:
    return list(_load(root / "competitions.json"))


def match_gender(match: RawMatch, competitions: list[dict[str, Any]]) -> str | None:
    """Competition gender of a match: from the match row, else competitions.json."""
    gender = match.get("home_team", {}).get("home_team_gender")
    if gender:
        return str(gender)
    key = (match["competition"]["competition_id"], match["season"]["season_id"])
    for c in competitions:
        if (c["competition_id"], c["season_id"]) == key:
            return str(c["competition_gender"])
    return None


def iter_matches(root: Path, genders: Collection[str] | None = None) -> Iterator[RawMatch]:
    """Every match row that also has an events file, in a stable order.

    `genders` restricts the matches to the curated competitions (config
    `curation.competition_genders`); None keeps every match.
    """
    competitions = load_competitions(root) if genders is not None else []
    for path in sorted((root / "matches").glob("*/*.json")):
        for match in sorted(_load(path), key=lambda m: m["match_id"]):
            if not (root / "events" / f"{match['match_id']}.json").exists():
                continue
            if genders is not None and match_gender(match, competitions) not in genders:
                continue
            yield match


def load_events(root: Path, match_id: int) -> list[RawEvent]:
    """Events of one match, sorted by index."""
    return sorted(_load(root / "events" / f"{match_id}.json"), key=lambda e: e["index"])


def load_three_sixty(root: Path, match_id: int) -> dict[str, dict[str, Any]] | None:
    """360 frames keyed by event uuid, or None when the match has no usable 360 data.

    A malformed file is treated as "no 360" rather than failing the whole build:
    at the pinned open-data commit, three-sixty/3845506.json is truncated upstream.
    """
    path = root / "three-sixty" / f"{match_id}.json"
    if not path.exists():
        return None
    try:
        frames = _load(path)
    except json.JSONDecodeError as exc:
        logger.warning("ignoring malformed 360 file %s: %s", path, exc)
        return None
    return {frame["event_uuid"]: frame for frame in frames}


def timestamp_seconds(timestamp: str) -> float:
    """'HH:MM:SS.mmm' (time since the period started) to seconds."""
    hours, minutes, seconds = timestamp.split(":")
    return int(hours) * 3600 + int(minutes) * 60 + float(seconds)

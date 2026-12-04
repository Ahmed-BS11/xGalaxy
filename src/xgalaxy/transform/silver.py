"""Silver layer: every raw StatsBomb event flattened into a typed `SilverEvent` row.

Output layout (one Parquet file per match):

    <data_dir>/silver/events/competition_id=<id>/season_id=<id>/<match_id>.parquet

One file per match keeps memory bounded on the multi-GB open-data dump: only one
match's events are ever in memory, and a rerun skips matches already written.
Read the whole table back with `io.read_table(silver_events_dir(cfg), SilverEvent)`.
Coordinates stay in StatsBomb's frame (pitch_length x pitch_width, acting team
attacking toward x = pitch_length); nothing is flipped here.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from xgalaxy.config import Config
from xgalaxy.transform import raw
from xgalaxy.transform.io import layer_dir, write_table
from xgalaxy.transform.schemas import SilverEvent

logger = logging.getLogger(__name__)

# Progress is a log cadence, not a data threshold, so it lives here rather than in config.
_LOG_EVERY_MATCHES = 100


def silver_events_dir(cfg: Config) -> Path:
    """Root of the partitioned silver events table."""
    return layer_dir(cfg, "silver") / "events"


def match_path(cfg: Config, competition_id: int, season_id: int, match_id: int) -> Path:
    """Parquet file holding one match's silver events."""
    return (
        silver_events_dir(cfg)
        / f"competition_id={competition_id}"
        / f"season_id={season_id}"
        / f"{match_id}.parquet"
    )


def _name(obj: dict[str, Any] | None) -> str | None:
    """StatsBomb nests categorical values as {"id": ..., "name": ...}; keep the name."""
    return None if obj is None else obj.get("name")


def _xy(loc: list[float] | None) -> tuple[float | None, float | None]:
    if not loc:
        return None, None
    return float(loc[0]), float(loc[1])


def _end_xyz(event: raw.RawEvent) -> tuple[float | None, float | None, float | None]:
    """End location of a pass, carry or shot. Only shots can carry a third (height) value."""
    for key in ("pass", "carry", "shot"):
        detail = event.get(key)
        if detail and detail.get("end_location"):
            loc = detail["end_location"]
            z = float(loc[2]) if len(loc) > 2 else None
            return float(loc[0]), float(loc[1]), z
    return None, None, None


def flatten_event(
    event: raw.RawEvent, match_id: int, competition_id: int, season_id: int
) -> SilverEvent:
    """One raw event dict to a validated SilverEvent row."""
    x, y = _xy(event.get("location"))
    end_x, end_y, end_z = _end_xyz(event)
    pass_ = event.get("pass") or {}
    shot = event.get("shot") or {}
    dribble = event.get("dribble") or {}
    pass_technique = _name(pass_.get("technique"))
    return SilverEvent(
        event_id=event["id"],
        match_id=match_id,
        competition_id=competition_id,
        season_id=season_id,
        index=event["index"],
        period=event["period"],
        timestamp_s=raw.timestamp_seconds(event["timestamp"]),
        minute=event["minute"],
        second=event["second"],
        type=event["type"]["name"],
        possession=event["possession"],
        possession_team=event["possession_team"]["name"],
        play_pattern=event["play_pattern"]["name"],
        team=event["team"]["name"],
        player=_name(event.get("player")),
        position=_name(event.get("position")),
        x=x,
        y=y,
        end_x=end_x,
        end_y=end_y,
        end_z=end_z,
        duration=event.get("duration"),
        # StatsBomb omits boolean flags when they are false.
        under_pressure=bool(event.get("under_pressure", False)),
        pass_type=_name(pass_.get("type")),
        pass_height=_name(pass_.get("height")),
        pass_outcome=_name(pass_.get("outcome")),
        pass_cross=bool(pass_.get("cross", False)),
        # Older data encodes through balls as a technique, newer data as a flag; accept both.
        pass_through_ball=bool(pass_.get("through_ball", False))
        or pass_technique == "Through Ball",
        pass_cut_back=bool(pass_.get("cut_back", False)),
        shot_xg=shot.get("statsbomb_xg"),
        shot_outcome=_name(shot.get("outcome")),
        shot_type=_name(shot.get("type")),
        shot_technique=_name(shot.get("technique")),
        shot_body_part=_name(shot.get("body_part")),
        dribble_outcome=_name(dribble.get("outcome")),
    )


def build_silver(cfg: Config, source_root: Path, force: bool = False) -> int:
    """Flatten every match under `source_root` into silver Parquet; returns rows written.

    `source_root` is laid out like open-data/data/ (data/bronze, or the test fixture).
    Matches whose file already exists are skipped unless `force`, so a rerun is cheap.
    """
    rows_written = 0
    n_written = n_skipped = 0
    matches = raw.iter_matches(source_root, cfg.curation.competition_genders)
    for n_seen, match in enumerate(matches, start=1):
        match_id = int(match["match_id"])
        competition_id = int(match["competition"]["competition_id"])
        season_id = int(match["season"]["season_id"])
        out = match_path(cfg, competition_id, season_id, match_id)
        if out.exists() and not force:
            n_skipped += 1
        else:
            rows = [
                flatten_event(e, match_id, competition_id, season_id)
                for e in raw.load_events(source_root, match_id)
            ]
            write_table(rows, out, SilverEvent)
            rows_written += len(rows)
            n_written += 1
        if n_seen % _LOG_EVERY_MATCHES == 0:
            logger.info(
                "silver: %d matches seen (%d written, %d skipped)", n_seen, n_written, n_skipped
            )
    logger.info(
        "silver done: %d matches written, %d skipped, %d rows", n_written, n_skipped, rows_written
    )
    return rows_written

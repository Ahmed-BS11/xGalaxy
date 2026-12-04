"""Silver layer on the 3-match fixture: row counts, orientation, bounds, idempotency."""

from __future__ import annotations

import json
from pathlib import Path

import polars as pl
import pytest

from xgalaxy.config import Config, load_config
from xgalaxy.transform import raw
from xgalaxy.transform.io import read_table
from xgalaxy.transform.schemas import SilverEvent
from xgalaxy.transform.silver import build_silver, match_path, silver_events_dir

FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"


@pytest.fixture
def cfg(tmp_path: Path) -> Config:
    return load_config(overrides={"paths.data_dir": str(tmp_path)})


@pytest.fixture
def silver(cfg: Config) -> pl.DataFrame:
    build_silver(cfg, FIXTURE)
    # read_table validates every row against SilverEvent.
    return read_table(silver_events_dir(cfg), SilverEvent)


def _total_fixture_events() -> int:
    return sum(
        len(json.loads(p.read_text(encoding="utf-8"))) for p in (FIXTURE / "events").glob("*.json")
    )


def test_row_count_matches_raw_events(cfg: Config) -> None:
    written = build_silver(cfg, FIXTURE)
    df = read_table(silver_events_dir(cfg), SilverEvent)
    assert written == df.height == _total_fixture_events()
    assert df["event_id"].n_unique() == df.height
    assert df["match_id"].n_unique() == 3


def test_partition_layout(cfg: Config) -> None:
    build_silver(cfg, FIXTURE)
    for match in raw.iter_matches(FIXTURE):
        path = match_path(
            cfg,
            match["competition"]["competition_id"],
            match["season"]["season_id"],
            match["match_id"],
        )
        assert path.exists()
        df = pl.read_parquet(path)
        assert df["competition_id"].unique().to_list() == [match["competition"]["competition_id"]]
        assert df["season_id"].unique().to_list() == [match["season"]["season_id"]]


def test_attacking_direction(cfg: Config, silver: pl.DataFrame) -> None:
    """StatsBomb normalises so the acting team always attacks toward x = pitch_length."""
    length = cfg.extraction.pitch_length
    shots = silver.filter(pl.col("type") == "Shot")
    groups = shots.group_by("match_id", "team").agg(
        pl.col("x").mean().alias("mean_x"),
        (pl.col("x") > length / 2).mean().alias("share_attacking_half"),
        pl.len().alias("n"),
    )
    # Two teams per match.
    assert groups.height == 6
    for row in groups.iter_rows(named=True):
        assert row["mean_x"] > 90, row
        assert row["share_attacking_half"] >= 0.95, row


def test_coordinates_within_pitch(cfg: Config, silver: pl.DataFrame) -> None:
    length, width = cfg.extraction.pitch_length, cfg.extraction.pitch_width
    for xc, yc in (("x", "y"), ("end_x", "end_y")):
        xs = silver[xc].drop_nulls()
        ys = silver[yc].drop_nulls()
        assert xs.len() > 0 and ys.len() > 0
        assert xs.min() >= 0 and xs.max() <= length, xc
        assert ys.min() >= 0 and ys.max() <= width, yc


def test_flattened_fields(silver: pl.DataFrame) -> None:
    shots = silver.filter(pl.col("type") == "Shot")
    assert shots["shot_xg"].null_count() == 0
    assert shots["shot_outcome"].null_count() == 0
    assert shots["end_x"].null_count() == 0
    # Shots on target carry a height; some (e.g. blocked) do not.
    assert shots["end_z"].drop_nulls().len() > 0
    assert silver.filter(pl.col("type") != "Shot")["end_z"].null_count() == (
        silver.filter(pl.col("type") != "Shot").height
    )
    passes = silver.filter(pl.col("type") == "Pass")
    assert passes["pass_height"].null_count() == 0
    assert passes["pass_cross"].sum() > 0
    assert passes["pass_through_ball"].sum() > 0
    assert passes["pass_cut_back"].sum() > 0
    assert silver["under_pressure"].sum() > 0
    assert silver.filter(pl.col("type") == "Dribble")["dribble_outcome"].null_count() == 0
    assert (silver["timestamp_s"] >= 0).all()


def test_idempotent_rerun(cfg: Config) -> None:
    first = build_silver(cfg, FIXTURE)
    paths = sorted(silver_events_dir(cfg).rglob("*.parquet"))
    mtimes = [p.stat().st_mtime_ns for p in paths]
    assert first > 0
    assert build_silver(cfg, FIXTURE) == 0
    assert [p.stat().st_mtime_ns for p in paths] == mtimes
    assert build_silver(cfg, FIXTURE, force=True) == first

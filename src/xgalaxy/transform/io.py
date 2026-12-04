"""Write and read Parquet tables validated against their Pydantic row model.

The Polars schema is derived from the model, so the Parquet types always match
the contract in `xgalaxy.transform.schemas`, even for an empty table.
"""

from __future__ import annotations

import datetime as dt
import logging
import types
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Any, Literal, Union, get_args, get_origin

import polars as pl
from pydantic import BaseModel

from xgalaxy.config import Config

logger = logging.getLogger(__name__)

Layer = Literal["bronze", "silver", "gold", "cache"]


def layer_dir(cfg: Config, layer: Layer) -> Path:
    """Absolute path of a data layer folder (data/bronze, data/silver, ...)."""
    return cfg.resolve(cfg.paths.data_dir) / layer


def _polars_type(annotation: Any) -> pl.DataType:
    origin = get_origin(annotation)
    if origin in (Union, types.UnionType):
        args = [a for a in get_args(annotation) if a is not type(None)]
        if len(args) != 1:
            raise TypeError(f"Unsupported union: {annotation}")
        return _polars_type(args[0])
    if origin is Literal:
        return pl.String()
    if origin is tuple:
        args = get_args(annotation)
        return pl.Array(_polars_type(args[0]), len(args))
    if origin is list:
        return pl.List(_polars_type(get_args(annotation)[0]))
    simple: dict[Any, pl.DataType] = {
        str: pl.String(),
        int: pl.Int64(),
        float: pl.Float64(),
        bool: pl.Boolean(),
        dt.date: pl.Date(),
        dt.datetime: pl.Datetime(),
    }
    if annotation in simple:
        return simple[annotation]
    raise TypeError(f"No Polars type for {annotation!r}")


def polars_schema(model: type[BaseModel]) -> pl.Schema:
    """Polars schema with one column per model field, in field order."""
    return pl.Schema(
        {name: _polars_type(field.annotation) for name, field in model.model_fields.items()}
    )


def to_frame(rows: Iterable[BaseModel], model: type[BaseModel]) -> pl.DataFrame:
    """Build a typed DataFrame from validated rows of `model`."""
    records = []
    for row in rows:
        if not isinstance(row, model):
            raise TypeError(f"Expected {model.__name__}, got {type(row).__name__}")
        records.append(row.model_dump())
    return pl.DataFrame(records, schema=polars_schema(model), orient="row")


def validate_frame(df: pl.DataFrame, model: type[BaseModel]) -> None:
    """Raise if the columns, dtypes or any row do not match `model`."""
    expected = polars_schema(model)
    if df.schema != expected:
        raise ValueError(
            f"{model.__name__} schema mismatch:\n expected {dict(expected)}\n got {dict(df.schema)}"
        )
    for record in df.iter_rows(named=True):
        model.model_validate(record)


def write_table(
    data: pl.DataFrame | Sequence[BaseModel], path: Path, model: type[BaseModel]
) -> pl.DataFrame:
    """Validate and write one Parquet file; returns the written frame."""
    df = data if isinstance(data, pl.DataFrame) else to_frame(data, model)
    df = df.select(list(model.model_fields)).cast(dict(polars_schema(model)))
    validate_frame(df, model)
    path.parent.mkdir(parents=True, exist_ok=True)
    df.write_parquet(path)
    logger.info("wrote %s rows to %s", df.height, path)
    return df


def read_table(path: Path, model: type[BaseModel], validate: bool = True) -> pl.DataFrame:
    """Read a Parquet file or a partitioned folder, optionally validating every row."""
    df = (
        pl.read_parquet(path / "**" / "*.parquet", hive_partitioning=True)
        if path.is_dir()
        else pl.read_parquet(path)
    )
    df = df.select(list(model.model_fields)).cast(dict(polars_schema(model)))
    if validate:
        validate_frame(df, model)
    return df

"""Pydantic contracts for the gold tables the project stage writes.

`gold/neighbors.parquet` (kNN per view), `gold/stars.parquet` (3D position,
cluster and render attributes per goal) and `gold/constellations.parquet` (one
named cluster per row). The eval and export stages read these, never the
intermediate arrays.
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field


class _Row(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class NeighborRow(_Row):
    """One neighbour of one goal in one view (rank 0 = nearest)."""

    goal_id: str
    view: str = Field(description="Embedding view name, or 'fused'")
    rank: int = Field(ge=0)
    neighbor_id: str
    similarity: float


class StarRow(_Row):
    """One goal on the map."""

    goal_id: str
    x: float
    y: float
    z: float
    cluster: int = Field(ge=-1, description="HDBSCAN label; -1 = noise (field star)")
    brightness: float = Field(ge=0, le=1)
    size: float = Field(gt=0)


class ConstellationRow(_Row):
    """One HDBSCAN cluster with its name."""

    cluster: int = Field(ge=0)
    name: str
    blurb: str
    size: int = Field(ge=1)
    medoid_id: str
    sample_ids: list[str] = Field(description="Goals whose cards named it, nearest medoid first")
    centroid_x: float
    centroid_y: float
    centroid_z: float
    member_hash: str
    namer: str

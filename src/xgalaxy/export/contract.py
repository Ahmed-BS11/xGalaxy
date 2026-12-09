"""The static web bundle contract, enforced in code.

`docs/bundle_contract.md` describes every file the site reads from
`web/public/data/`; this module is its executable form. Every JSON file is
written through one of the frozen models below (and the fixture bundle test
reads them back through the same models), and the two binary files are packed
and unpacked only by the helpers here, so the exporter and the documented
layout cannot drift apart silently.

Per-goal arrays everywhere are in *row order*: row `i` is `meta.goal_ids[i]`.
Rows are integers so the browser can index typed arrays directly.
"""

from __future__ import annotations

import datetime as dt
from typing import Literal

import numpy as np
from pydantic import BaseModel, ConfigDict, Field, model_validator

from xgalaxy.transform.schemas import GameState

# Bumped on any breaking change to a file's layout or schema; the site checks it.
CONTRACT_VERSION = 2

MANIFEST = "manifest.json"
POINTS = "points.bin"
ATTRS = "attrs.bin"
META = "meta.json"
NEIGHBORS = "neighbors.json"
NAMES = "names.json"
GOALS_DIR = "goals"
SEARCH_VECTORS = "search/vectors.i8.bin"
SEARCH_SCALE = "search/scale.json"
SEARCH_IDS = "search/ids.json"
HIGHLIGHTS = "highlights.json"

# Fetched before the first frame; their total is held under the initial-load budget.
INITIAL_FILES = (MANIFEST, POINTS, ATTRS, META, NEIGHBORS, NAMES)

# attrs.bin encodings. These are wire formats, not tunable thresholds.
NOISE_CLUSTER = 0xFFFF  # Uint16 cluster value of an unclustered "field star"
BRIGHTNESS_SCALE = 255  # Uint8 brightness = round(brightness * 255)
SIZE_SCALE = 100  # Uint8 size = round(size multiplier * 100); 100 = normal star

NeighborView = Literal["geometry", "semantic", "finish", "fused"]
ChipField = Literal["competition", "team", "player"]


def shard_name(shard: int) -> str:
    """Path of a goal shard: `goals/0000.json`, `goals/0001.json`, ..."""
    return f"{GOALS_DIR}/{shard:04d}.json"


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


# ---------------------------------------------------------------- manifest.json


class FileEntry(_Model):
    path: str = Field(description="Relative to the bundle root, '/'-separated")
    bytes: int = Field(ge=0)
    sha256: str


class Manifest(_Model):
    """Fetched first, uncached; every other URL gets `?v={version}` for cache busting."""

    contract: int = CONTRACT_VERSION
    version: str = Field(description="Content hash of every other file (16 hex chars)")
    n_goals: int
    goal_shard_size: int
    n_shards: int
    initial: list[FileEntry] = Field(description="Loaded at start, manifest excluded")
    lazy: list[FileEntry]
    initial_bytes: int = Field(description="Initial files including manifest.json itself")


# ---------------------------------------------------------------- meta.json


class Vocab(_Model):
    """Sorted value lists; per-goal columns store indexes into them."""

    competition: list[str]
    season: list[str]
    team: list[str] = Field(description="Shared by the team and opponent columns")
    player: list[str] = Field(description="Shared by the player (scorer) and assister columns")
    stage: list[str]
    technique: list[str]
    body_part: list[str]
    play_pattern: list[str]
    shot_type: list[str]


class GoalColumns(_Model):
    """Column-oriented per-goal fields for filters and the hover card; length n_goals each."""

    competition: list[int]
    season: list[int]
    team: list[int]
    opponent: list[int]
    player: list[int]
    assister: list[int] = Field(description="Index into vocab.player, -1 when unassisted/unknown")
    stage: list[int]
    technique: list[int]
    body_part: list[int]
    play_pattern: list[int]
    shot_type: list[int]
    minute: list[int]
    xg: list[float]
    is_penalty: list[bool]


class Constellation(_Model):
    id: int = Field(ge=0, description="The cluster value used in attrs.bin")
    name: str = Field(description="At most 3 words")
    blurb: str = Field(description="At most 20 words")
    size: int = Field(ge=1)
    centroid: tuple[float, float, float] = Field(description="Mean member position (points.bin)")
    medoid: int = Field(ge=0, description="Row of the most central member")


class Meta(_Model):
    n_goals: int
    radius: float = Field(description="Every star lies within this distance of the origin")
    goal_ids: list[str]
    vocab: Vocab
    goals: GoalColumns
    constellations: list[Constellation] = Field(description="Sorted by id")
    noise_count: int


# ---------------------------------------------------------------- neighbors.json


class Neighbors(_Model):
    """Top-k rows per goal, nearest first; an empty list means no vector in that view."""

    k: int
    sources: dict[NeighborView, str] = Field(description="Embedding behind each view")
    views: dict[NeighborView, list[list[int]]]


# ---------------------------------------------------------------- names.json


class Chip(_Model):
    text: str = Field(description="Exact name to match in the query (case-insensitive)")
    field: ChipField
    value: int = Field(description="Index into meta.vocab[field]")
    count: int = Field(ge=1, description="Goals the chip selects")


class Names(_Model):
    """Search chips, longest text first so a greedy matcher prefers full names.

    A player chip selects goals the player scored or assisted; a team chip goals
    the team scored; a competition chip that competition's goals.
    """

    chips: list[Chip]


# ---------------------------------------------------------------- goals/{shard}.json


class CardFacts(_Model):
    """The goal card (gold goal_cards) without its chain, which `GoalDetail.chain` replaces."""

    competition: str
    season: str
    competition_stage: str
    date: dt.date
    team: str
    opponent: str
    player: str
    minute: int
    score_before: tuple[int, int] = Field(description="(team, opponent)")
    score_after: tuple[int, int]
    final_score: tuple[int, int]
    game_state: GameState
    is_winning_goal: bool
    xg: float
    technique: str
    body_part: str
    shot_type: str
    play_pattern: str
    set_piece_origin: str | None
    is_penalty: bool
    chain_duration_s: float
    n_passes: int


class ReplayStep(_Model):
    """One build-up event in pitch units (120 x 80, attacking toward x = 120)."""

    type: Literal["Pass", "Carry", "Dribble", "Shot"]
    player: str | None
    x0: float
    y0: float
    x1: float
    y1: float
    t: float = Field(le=0, description="Seconds relative to the shot (shot = 0)")
    pass_type: str | None
    pass_height: str | None
    cross: bool
    through_ball: bool
    cut_back: bool
    under_pressure: bool


class ShotEnd(_Model):
    """Where the shot ended: y across the goal mouth, z height (None if unrecorded)."""

    x: float
    y: float
    z: float | None


class FreezePlayer(_Model):
    source: Literal["shot", "360"]
    player: str | None
    teammate: bool
    keeper: bool
    actor: bool
    x: float
    y: float


class GoalDetail(_Model):
    row: int
    goal_id: str
    card: CardFacts
    description: str | None = Field(description="Full-variant description; None if not built")
    description_source: Literal["llm", "template"] | None
    tags: list[str]
    scorer: str
    assister: str | None
    chain: list[ReplayStep] = Field(description="Ordered; the last step is the shot")
    shot_end: ShotEnd
    freeze: list[FreezePlayer]


class GoalShard(_Model):
    shard: int
    rows: tuple[int, int] = Field(description="[first, last + 1) rows held by this shard")
    goals: list[GoalDetail] = Field(description="In row order")


# ---------------------------------------------------------------- search/


class SearchScale(_Model):
    """Per-row int8 quantization of the full-variant vectors.

    cosine(query, row j) ~= scales[j] * dot(query, int8 row j) for a unit-norm query.
    """

    model: str
    view: str
    dim: int
    n: int
    scales: list[float]


class SearchIds(_Model):
    rows: list[int] = Field(description="Bundle row of each search vector, in vector order")


# ---------------------------------------------------------------- highlights.json


class Highlight(_Model):
    row: int
    goal_id: str
    youtube_id: str
    start_s: int = Field(ge=0)
    # Optional and last, so contract 1 readers that ignore it keep working: the site
    # loops a hover preview over [start_s, end_s) and falls back to a fixed length.
    end_s: int | None = Field(default=None, description="Clip end in seconds; null = open-ended")

    @model_validator(mode="after")
    def _end_after_start(self) -> Highlight:
        if self.end_s is not None and self.end_s <= self.start_s:
            raise ValueError(f"end_s ({self.end_s}) must be after start_s ({self.start_s})")
        return self


class Highlights(_Model):
    highlights: list[Highlight] = Field(description="Sorted by row")


# ---------------------------------------------------------------- binary files


def pack_points(xyz: np.ndarray) -> bytes:
    """points.bin: little-endian Float32, (n, 3) row-major."""
    arr = np.asarray(xyz, dtype="<f4")
    if arr.ndim != 2 or arr.shape[1] != 3:
        raise ValueError(f"points must be (n, 3), got {arr.shape}")
    return arr.tobytes(order="C")


def unpack_points(data: bytes) -> np.ndarray:
    return np.frombuffer(data, dtype="<f4").reshape(-1, 3)


def pack_attrs(cluster: np.ndarray, brightness: np.ndarray, size: np.ndarray) -> bytes:
    """attrs.bin: Uint16 cluster x n, then Uint8 brightness x n, then Uint8 size x n.

    The Uint16 block comes first so it starts 2-byte aligned for a JS Uint16Array view.
    """
    cluster = np.asarray(cluster)
    n = cluster.shape[0]
    if np.asarray(brightness).shape != (n,) or np.asarray(size).shape != (n,):
        raise ValueError("cluster, brightness and size must have the same length")
    if cluster.size and (cluster.min() < -1 or cluster.max() >= NOISE_CLUSTER):
        raise ValueError("cluster ids must be in [-1, 65534]")
    c = np.where(cluster < 0, NOISE_CLUSTER, cluster).astype("<u2")
    b = np.rint(np.clip(brightness, 0.0, 1.0) * BRIGHTNESS_SCALE).astype(np.uint8)
    s = np.rint(np.clip(size, 0.0, 255 / SIZE_SCALE) * SIZE_SCALE).astype(np.uint8)
    return c.tobytes() + b.tobytes() + s.tobytes()


def unpack_attrs(data: bytes) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Inverse of pack_attrs: (cluster with -1 for noise, brightness, size) as floats."""
    if len(data) % 4:
        raise ValueError("attrs.bin length must be a multiple of 4")
    n = len(data) // 4
    c = np.frombuffer(data, dtype="<u2", count=n).astype(np.int64)
    b = np.frombuffer(data, dtype=np.uint8, count=n, offset=2 * n) / BRIGHTNESS_SCALE
    s = np.frombuffer(data, dtype=np.uint8, count=n, offset=3 * n) / SIZE_SCALE
    return np.where(c == NOISE_CLUSTER, -1, c), b, s


def quantize_rows(vectors: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Symmetric per-row int8: q = rint(v / s), s = max|v| / 127 (s = 1 for a zero row)."""
    v = np.asarray(vectors, dtype=np.float64)
    peak = np.abs(v).max(axis=1) if v.size else np.zeros(v.shape[0])
    scales = np.where(peak > 0, peak / 127.0, 1.0)
    q = np.clip(np.rint(v / scales[:, None]), -127, 127).astype(np.int8)
    return q, scales.astype(np.float32)

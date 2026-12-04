"""Constellation names: a short name and a one-line blurb for every cluster.

For each cluster the namer sees the cards of the `clustering.naming_sample`
goals nearest the cluster medoid (in fused space), nearest first, ties by goal
id, so the input and therefore the name are deterministic.

Namers implement the `Namer` protocol and work on a batch of clusters, which
suits a batched LLM call. `TemplateNamer` is a deterministic, offline namer
built from the sample's dominant traits; an LLM namer plugs in through the same
protocol and calls `xgalaxy.llm.client` (the single entry point for LLM calls)
with the sample cards, returning the same validated `ConstellationName`.
`name_clusters` caches every result on disk keyed by the namer and a hash of
the cluster's members, and makes names unique across the map.
"""

from __future__ import annotations

import hashlib
import itertools
import json
import logging
import statistics
from collections import Counter
from collections.abc import Iterator, Sequence
from pathlib import Path
from typing import Protocol

from pydantic import BaseModel, ConfigDict, Field, field_validator

from xgalaxy.config import Config
from xgalaxy.transform.schemas import GoalCardContent

logger = logging.getLogger(__name__)

MAX_NAME_WORDS = 3
MAX_BLURB_WORDS = 20
# Suffixes that tell apart clusters whose traits give the same name, like a
# star catalogue's Bayer letters.
_SUFFIXES = ("Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta", "Iota")


class ConstellationName(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    name: str = Field(min_length=1)
    blurb: str = Field(min_length=1)

    @field_validator("name")
    @classmethod
    def _short_name(cls, value: str) -> str:
        if len(value.split()) > MAX_NAME_WORDS:
            raise ValueError(f"name has more than {MAX_NAME_WORDS} words: {value!r}")
        return value

    @field_validator("blurb")
    @classmethod
    def _short_blurb(cls, value: str) -> str:
        if len(value.split()) > MAX_BLURB_WORDS:
            raise ValueError(f"blurb has more than {MAX_BLURB_WORDS} words: {value!r}")
        return value


class ClusterSample(BaseModel):
    """What a namer may see about one cluster."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    cluster: int
    size: int
    cards: list[GoalCardContent] = Field(description="Sample cards, nearest the medoid first")


class Namer(Protocol):
    """Names a batch of clusters; `key` identifies the namer and its prompt in the cache."""

    @property
    def key(self) -> str: ...

    def name(self, samples: Sequence[ClusterSample]) -> list[ConstellationName]: ...


def _share(values: Sequence[object], target: object) -> float:
    return sum(1 for v in values if v == target) / len(values) if values else 0.0


class TemplateNamer:
    """Offline namer: '[where] <origin> <finish>' from traits most of the sample shares.

    `where` is the shot zone (close range, long range, or a side of the box)
    when one dominates. Penalty clusters are named by the side of the goal
    the ball went instead.
    """

    key = "template-v1"

    def __init__(self, cfg: Config) -> None:
        cl = cfg.clustering
        self.share = cl.naming_dominant_share
        self.close_range = cl.naming_close_range
        self.long_range = cl.naming_long_range
        self.side_band = cl.naming_side_band
        self.mouth_band = cl.naming_mouth_band
        self.goal = (cfg.extraction.pitch_length, cfg.extraction.pitch_width / 2)
        self.team_move_passes = cfg.eval.team_move_min_passes
        self.solo_max_passes = cfg.eval.solo_run_max_passes

    def _dominant(self, values: Sequence[object], target: object) -> bool:
        return _share(values, target) >= self.share

    def _origin(self, cards: Sequence[GoalCardContent]) -> str:
        origins = [c.set_piece_origin for c in cards]
        set_pieces = {
            "Corner": "Corner",
            "Direct Corner": "Corner",
            "Free Kick": "Free-Kick",
            "Direct Free Kick": "Free-Kick",
            "Throw-in": "Throw-in",
        }
        mapped = [set_pieces.get(o or "") for o in origins]
        for word in ("Corner", "Free-Kick", "Throw-in"):
            if self._dominant(mapped, word):
                return word
        if self._dominant([c.play_pattern for c in cards], "From Counter"):
            return "Counter"
        passes = statistics.median(c.n_passes for c in cards)
        if passes >= self.team_move_passes:
            return "Team-Move"
        if passes <= self.solo_max_passes:
            return "Direct"
        return "Open-Play"

    def _finish(self, cards: Sequence[GoalCardContent]) -> str:
        techniques = [c.technique for c in cards]
        if self._dominant([c.body_part for c in cards], "Head"):
            return "Headers"
        for technique, word in (
            ("Volley", "Volleys"),
            ("Half Volley", "Volleys"),
            ("Lob", "Chips"),
            ("Backheel", "Backheels"),
            ("Overhead Kick", "Bicycles"),
        ):
            if self._dominant(techniques, technique):
                return word
        if self._dominant([c.body_part for c in cards], "Left Foot"):
            return "Left-Footers"
        if self._dominant([c.body_part for c in cards], "Right Foot"):
            return "Right-Footers"
        return "Finishes"

    def _zone(self, card: GoalCardContent) -> str | None:
        x, y = card.chain[-1].start if card.chain else (self.goal[0], self.goal[1])
        distance = ((self.goal[0] - x) ** 2 + (self.goal[1] - y) ** 2) ** 0.5
        if distance <= self.close_range:
            return "Close-Range"
        if distance >= self.long_range:
            return "Long-Range"
        # Attacking toward x = 120 with y growing down the pitch: small y is the left.
        if y < self.goal[1] - self.side_band:
            return "Left-Side"
        if y > self.goal[1] + self.side_band:
            return "Right-Side"
        return None

    def _penalty_side(self, cards: Sequence[GoalCardContent]) -> str:
        """Side of the goal mouth the sample's penalties went (shooter's view)."""
        end_y = statistics.median(c.chain[-1].end[1] if c.chain else self.goal[1] for c in cards)
        if end_y < self.goal[1] - self.mouth_band:
            return "Left"
        if end_y > self.goal[1] + self.mouth_band:
            return "Right"
        return "Centre"

    def _where(self, cards: Sequence[GoalCardContent]) -> str | None:
        zones = [self._zone(c) for c in cards]
        for word in ("Close-Range", "Long-Range", "Left-Side", "Right-Side"):
            if self._dominant(zones, word):
                return word
        return None

    def _blurb(self, sample: ClusterSample) -> str:
        cards = sample.cards
        pattern = Counter(c.play_pattern for c in cards).most_common(1)[0][0]
        body = Counter(c.body_part for c in cards).most_common(1)[0][0]
        passes = statistics.median(c.n_passes for c in cards)
        xg = statistics.median(c.xg for c in cards)
        noun = "pass" if passes == 1 else "passes"
        return (
            f"{sample.size} goals, mostly {pattern.lower()} build-ups finished with the "
            f"{body.lower()}; about {passes:g} {noun}, median xG {xg:.2f}."
        )

    def name(self, samples: Sequence[ClusterSample]) -> list[ConstellationName]:
        out = []
        for sample in samples:
            if not sample.cards:
                raise ValueError(f"cluster {sample.cluster} has no sample cards")
            if self._dominant([c.is_penalty for c in sample.cards], True):
                # The spot is fixed, so where the ball went is what tells penalties apart.
                name = f"Penalties {self._penalty_side(sample.cards)}"
            else:
                words = [self._where(sample.cards), self._origin(sample.cards)]
                name = " ".join([w for w in words if w] + [self._finish(sample.cards)])
            blurb = " ".join(self._blurb(sample).split()[:MAX_BLURB_WORDS])
            out.append(ConstellationName(name=name, blurb=blurb))
        return out


def member_hash(member_ids: Sequence[str], sample_ids: Sequence[str]) -> str:
    """Cache key part: who is in the cluster and which cards the namer saw."""
    payload = json.dumps([sorted(member_ids), list(sample_ids)])
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def _cache_file(cache_dir: Path, namer_key: str, digest: str) -> Path:
    return cache_dir / namer_key / f"{digest}.json"


def _suffixes() -> Iterator[str]:
    yield from _SUFFIXES
    yield from (str(i) for i in itertools.count(len(_SUFFIXES) + 2))


def unique_names(names: Sequence[ConstellationName]) -> list[ConstellationName]:
    """Make every name unique (earlier clusters, the larger ones, keep theirs).

    A repeat gets the first unused catalogue suffix; when the name already has
    the maximum word count, the suffix replaces its first word (the zone).
    """
    used: set[str] = set()
    out = []
    for item in names:
        name = item.name
        if name in used:
            # Keep the trailing words (origin and finish), drop a leading zone word.
            stem = " ".join(name.split()[-(MAX_NAME_WORDS - 1) :])
            name = next(f"{stem} {sfx}" for sfx in _suffixes() if f"{stem} {sfx}" not in used)
            item = item.model_copy(update={"name": name})
        used.add(name)
        out.append(item)
    return out


def name_clusters(
    namer: Namer,
    samples: Sequence[ClusterSample],
    hashes: Sequence[str],
    cache_dir: Path,
) -> list[ConstellationName]:
    """Names for every sample (cached per namer and member hash), made unique."""
    results: dict[int, ConstellationName] = {}
    todo: list[int] = []
    for i, digest in enumerate(hashes):
        path = _cache_file(cache_dir, namer.key, digest)
        if path.exists():
            results[i] = ConstellationName.model_validate_json(path.read_text(encoding="utf-8"))
        else:
            todo.append(i)
    if todo:
        fresh = namer.name([samples[i] for i in todo])
        if len(fresh) != len(todo):
            raise ValueError(f"namer {namer.key} returned {len(fresh)} names for {len(todo)}")
        for i, item in zip(todo, fresh, strict=True):
            path = _cache_file(cache_dir, namer.key, hashes[i])
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(item.model_dump_json(), encoding="utf-8")
            results[i] = item
    logger.info("named %d clusters (%d from cache)", len(samples), len(samples) - len(todo))
    return unique_names([results[i] for i in range(len(samples))])

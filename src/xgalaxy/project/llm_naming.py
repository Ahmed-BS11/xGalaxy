"""LLM constellation namer: `semantic.naming_model` names every cluster.

It implements the `Namer` protocol of `xgalaxy.project.naming` and goes through
`xgalaxy.llm.client`, the single entry point for LLM calls. Every cluster is
sent as its size plus the full cards of its sample goals (nearest the medoid
first). All clusters fit in one request (`clustering.naming_clusters_per_request`),
so the model sees the whole map and can keep the names distinct.

A cluster's request id is a hash of its size and sample goal ids: the client's
response cache then reuses a name only while the cluster's sample is unchanged.
A name that repeats an earlier (larger) cluster's is asked for again once, with
the names in use listed. If any cluster gets no valid name, `name` raises
`NamingIncompleteError` and the project stage falls back to the template namer
for the whole map; the valid answers stay cached, so the next run only asks for
the missing ones.
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Callable, Sequence
from typing import Any

from xgalaxy.config import Config
from xgalaxy.describe.cards import card_payload
from xgalaxy.llm.client import (
    ItemsResult,
    LLMClient,
    LLMError,
    MissingApiKeyError,
    gemini_backend,
)
from xgalaxy.project.naming import MAX_BLURB_WORDS, MAX_NAME_WORDS, ClusterSample, ConstellationName

logger = logging.getLogger(__name__)

VARIANT = "constellations"
# Second round for clusters whose first name repeats an earlier cluster's.
RENAME_VARIANT = "constellations-distinct"
RENAME_ROUNDS = 2
ID_KEY = "cluster_id"

_SYSTEM = f"""\
You name the constellations of a 3D star map of football (soccer) goals. Each
constellation is a cluster of goals that are similar in how the move unfolded
and how it was described.

You receive a JSON list of clusters. Each has "cluster_id", "size" (number of
goals) and "goals": the cards of a few typical goals, most typical first.
For EACH cluster return one item with:
- "cluster_id": copied exactly,
- "name": 1 to {MAX_NAME_WORDS} words in Title Case, naming what the goals have
  in common (e.g. "Far-Post Headers", "Edge-of-Box Curlers", "Penalty Kicks Left"),
- "blurb": one sentence of at most {MAX_BLURB_WORDS} words saying what these goals share.

Rules:
- Base names and blurbs ONLY on what most cards in the cluster share: how the
  move started, its build-up, where the shot was taken, the body part and
  technique. Do not name a single player, team or match unless nearly every
  card shares it.
- Every name must be different from every other name in the list.
- Pitch coordinates are (x, y) on a 120 x 80 pitch; the scoring team attacks
  toward x = 120 and the goal mouth is at x = 120, y = 40.
- Return one item per cluster, in the same order, and nothing else.
"""


_RENAME = """
- These names are already used by other constellations and must NOT be used
  again, nor anything differing only in case or plural: {names}. Pick a name that says
  what sets each cluster apart from those.
"""

_REJECTED = """
- These answers were already rejected because the name is taken; do not give
  them again, choose clearly different wording: {names}.
"""


class NamingIncompleteError(LLMError):
    """The LLM gave no valid name for at least one cluster."""


def name_key(name: str) -> str:
    """Comparison key: case and a plural "s" do not make two names different."""
    return " ".join(w.removesuffix("s") for w in name.casefold().split())


def sample_id(sample: ClusterSample) -> str:
    """Request id of a cluster: changes whenever its size or sample changes."""
    payload = json.dumps([sample.size, [c.goal_id for c in sample.cards]])
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def cluster_text(sample: ClusterSample, cluster_id: str) -> str:
    """Compact JSON of one cluster: its size and its sample's full cards."""
    payload = {
        ID_KEY: cluster_id,
        "size": sample.size,
        "goals": [card_payload(c, masked=False) for c in sample.cards],
    }
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def user_prompt(texts: Sequence[str]) -> str:
    clusters = ",\n".join(texts)
    return f"Clusters ({len(texts)}):\n[\n{clusters}\n]"


def response_json_schema() -> dict[str, Any]:
    item = {
        "type": "object",
        "properties": {
            ID_KEY: {"type": "string"},
            "name": {"type": "string"},
            "blurb": {"type": "string"},
        },
        "required": [ID_KEY, "name", "blurb"],
        "additionalProperties": False,
    }
    return {
        "type": "object",
        "properties": {"items": {"type": "array", "items": item}},
        "required": ["items"],
        "additionalProperties": False,
    }


def _validate(item: dict[str, Any]) -> ConstellationName:
    return ConstellationName.model_validate({k: v for k, v in item.items() if k != ID_KEY})


class LLMNamer:
    """Names clusters with `semantic.naming_model` through `LLMClient`."""

    def __init__(self, cfg: Config, client: LLMClient) -> None:
        self.client = client
        self.per_request = cfg.clustering.naming_clusters_per_request

    @property
    def key(self) -> str:
        return f"llm-{self.client.model}-{self.client.prompt_version}"

    def _ask(
        self,
        variant: str,
        system: str,
        samples: Sequence[ClusterSample],
        validate: Callable[[dict[str, Any]], ConstellationName],
    ) -> tuple[list[str], ItemsResult]:
        ids = [sample_id(s) for s in samples]
        items = {i: cluster_text(s, i) for i, s in zip(ids, samples, strict=True)}
        result = self.client.generate_items(
            variant,
            system,
            items,
            user_prompt,
            response_json_schema(),
            validate,
            per_request=self.per_request,
            id_key=ID_KEY,
        )
        return ids, result

    def name(self, samples: Sequence[ClusterSample]) -> list[ConstellationName]:
        ids, result = self._ask(VARIANT, _SYSTEM, samples, _validate)
        if result.failures:
            reasons = sorted(set(result.failures.values()))
            raise NamingIncompleteError(
                f"{len(result.failures)} of {len(samples)} clusters unnamed: {reasons[:3]}"
            )
        names = [ConstellationName.model_validate(result.outputs[i]) for i in ids]
        names = self._distinct(samples, names)
        usage = self.client.usage()
        logger.info(
            "constellation names: %d requests, $%.4f",
            sum(usage.requests.values()),
            sum(usage.cost_usd.values()),
        )
        return names

    def _distinct(
        self, samples: Sequence[ClusterSample], names: list[ConstellationName]
    ) -> list[ConstellationName]:
        """Ask again for every name an earlier (larger) cluster already holds.

        Up to `RENAME_ROUNDS` rounds; each lists the names in use and, after the
        first, the answers already rejected (the model tends to repeat itself
        when only told what is taken). Repeats still left go to `unique_names`,
        which adds a catalogue suffix.
        """
        out = list(names)
        taken: set[str] = set()
        repeats: list[int] = []
        for i, item in enumerate(out):
            if name_key(item.name) in taken:
                repeats.append(i)
            else:
                taken.add(name_key(item.name))
        n_repeats = len(repeats)
        rejected: set[str] = set()

        def validate(item: dict[str, Any]) -> ConstellationName:
            name = _validate(item)
            if name_key(name.name) in taken:
                rejected.add(name.name)
                raise ValueError(f"name already taken: {name.name!r}")
            # Renamed clusters must also differ from each other.
            taken.add(name_key(name.name))
            return name

        for round_no in range(1, RENAME_ROUNDS + 1):
            if not repeats:
                break
            held = sorted({n.name for n in out})
            system = _SYSTEM + _RENAME.format(names=json.dumps(held, ensure_ascii=False))
            if rejected:
                system += _REJECTED.format(names=json.dumps(sorted(rejected), ensure_ascii=False))
            variant = RENAME_VARIANT if round_no == 1 else f"{RENAME_VARIANT}-{round_no}"
            ids, result = self._ask(variant, system, [samples[i] for i in repeats], validate)
            for i, rid in zip(repeats, ids, strict=True):
                if rid in result.outputs:
                    out[i] = ConstellationName.model_validate(result.outputs[rid])
            repeats = [i for i, rid in zip(repeats, ids, strict=True) if rid not in result.outputs]
        logger.info("constellation names: %d repeated, %d still repeated", n_repeats, len(repeats))
        return out


def make_namer(cfg: Config) -> LLMNamer | None:
    """The LLM namer, or None when the config asks for templates or no key is set."""
    if cfg.clustering.naming_provider != "llm":
        return None
    try:
        backend = gemini_backend()
    except MissingApiKeyError as exc:
        logger.warning("%s Constellations get template names.", exc)
        return None
    client = LLMClient(
        cfg.semantic,
        cfg.resolve(cfg.semantic.cache_dir),
        backend,
        model=cfg.semantic.naming_model,
        prompt_version=cfg.clustering.naming_prompt_version,
    )
    return LLMNamer(cfg, client)

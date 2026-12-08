"""The `xgalaxy project` stage: fuse, neighbours, layout, clusters, names, stars.

Reads the gold goals and cards plus whatever embedding views exist, and writes
`gold/embeddings/fused.parquet`, `gold/neighbors.parquet`, `gold/stars.parquet`
and `gold/constellations.parquet`. The stage is cached by a hash of its inputs
(view files, gold goals and cards, the relevant config); a view produced later
changes that hash, so the next run rebuilds with it.
"""

from __future__ import annotations

import hashlib
import json
import logging
from pathlib import Path

import numpy as np
import polars as pl
from pydantic import BaseModel, ConfigDict

from xgalaxy.config import Config
from xgalaxy.embed.base import embeddings_path, write_embeddings
from xgalaxy.llm.client import LLMError
from xgalaxy.project import layout, llm_naming, naming, stars
from xgalaxy.project.fuse import fuse, load_view
from xgalaxy.project.knn import cosine_knn, neighbor_similarities
from xgalaxy.project.schemas import ConstellationRow, NeighborRow, StarRow
from xgalaxy.transform import io
from xgalaxy.transform.schemas import Goal, GoalCard, GoalCardContent

logger = logging.getLogger(__name__)

FUSED_VIEW = "fused"
INPUTS_FILE = "_project_inputs.json"


class ProjectSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    n_goals: int
    n_clusters: int
    noise_share: float
    view_coverage: dict[str, int]
    cached: bool = False


def output_paths(cfg: Config) -> dict[str, Path]:
    gold = io.layer_dir(cfg, "gold")
    return {
        "neighbors": gold / "neighbors.parquet",
        "stars": gold / "stars.parquet",
        "constellations": gold / "constellations.parquet",
        "fused": embeddings_path(cfg, FUSED_VIEW),
    }


def _view_names(cfg: Config) -> list[str]:
    names = set(cfg.fusion.weights) | set(cfg.neighbors.views)
    return sorted(names - {FUSED_VIEW})


def input_hash(cfg: Config, namer_key: str = "") -> str:
    """Hash of everything the stage reads; a changed view file or namer changes it."""
    digest = hashlib.sha256()
    gold = io.layer_dir(cfg, "gold")
    files = [gold / "goals.parquet", gold / "goal_cards.parquet"]
    files += [embeddings_path(cfg, v) for v in _view_names(cfg)]
    for path in files:
        digest.update(path.name.encode())
        digest.update(hashlib.sha256(path.read_bytes()).digest() if path.exists() else b"-")
    settings = {
        "seed": cfg.seed,
        "fusion": cfg.fusion.model_dump(),
        "neighbors": cfg.neighbors.model_dump(),
        "layout": cfg.layout.model_dump(),
        "clustering": cfg.clustering.model_dump(),
        "stars": cfg.stars.model_dump(),
        "namer": namer_key,
    }
    digest.update(json.dumps(settings, sort_keys=True).encode())
    return digest.hexdigest()


def _neighbor_rows(
    goal_ids: list[str], view: str, vectors: np.ndarray, present: np.ndarray, k: int
) -> list[dict[str, object]]:
    nbrs = cosine_knn(vectors, k, present)
    sims = neighbor_similarities(vectors, nbrs)
    rows: list[dict[str, object]] = []
    for i, j in zip(*np.nonzero(nbrs >= 0), strict=True):
        rows.append(
            {
                "goal_id": goal_ids[i],
                "view": view,
                "rank": int(j),
                "neighbor_id": goal_ids[nbrs[i, j]],
                "similarity": float(sims[i, j]),
            }
        )
    return rows


def _sample(
    fused: np.ndarray, members: np.ndarray, goal_ids: list[str], n: int
) -> tuple[int, list[int]]:
    """Medoid row and the `n` member rows nearest it (medoid first, ties by goal id)."""
    sub = fused[members].astype(np.float64)
    sims = sub @ sub.T
    # Medoid: the member with the highest total similarity; ties to the lower goal id.
    totals = sims.sum(axis=1)
    medoid_pos = min(
        range(len(members)), key=lambda p: (-round(totals[p], 9), goal_ids[members[p]])
    )
    to_medoid = sims[medoid_pos]
    order = sorted(
        range(len(members)), key=lambda p: (-round(to_medoid[p], 9), goal_ids[members[p]])
    )
    return int(members[medoid_pos]), [int(members[p]) for p in order[:n]]


def _constellations(
    cfg: Config,
    goal_ids: list[str],
    fused: np.ndarray,
    labels: np.ndarray,
    xyz: np.ndarray,
    cards: dict[str, GoalCardContent],
    namer: naming.Namer,
) -> list[ConstellationRow]:
    clusters = sorted(int(c) for c in np.unique(labels) if c >= 0)
    samples, hashes, info = [], [], []
    for c in clusters:
        members = np.flatnonzero(labels == c)
        medoid, sample_rows = _sample(fused, members, goal_ids, cfg.clustering.naming_sample)
        sample_ids = [goal_ids[r] for r in sample_rows]
        samples.append(
            naming.ClusterSample(cluster=c, size=len(members), cards=[cards[g] for g in sample_ids])
        )
        hashes.append(naming.member_hash([goal_ids[m] for m in members], sample_ids))
        info.append((members, medoid, sample_ids))
    names = naming.name_clusters(
        namer, samples, hashes, io.layer_dir(cfg, "cache") / "constellations"
    )
    rows = []
    for c, item, digest, (members, medoid, sample_ids) in zip(
        clusters, names, hashes, info, strict=True
    ):
        centroid = xyz[members].mean(axis=0)
        rows.append(
            ConstellationRow(
                cluster=c,
                name=item.name,
                blurb=item.blurb,
                size=len(members),
                medoid_id=goal_ids[medoid],
                sample_ids=sample_ids,
                centroid_x=float(centroid[0]),
                centroid_y=float(centroid[1]),
                centroid_z=float(centroid[2]),
                member_hash=digest,
                namer=namer.key,
            )
        )
    return rows


def build_project(
    cfg: Config, force: bool = False, namer: naming.Namer | None = None
) -> ProjectSummary:
    """Run the stage; skipped when the inputs hash matches the last run."""
    gold = io.layer_dir(cfg, "gold")
    outputs = output_paths(cfg)
    inputs_file = gold / INPUTS_FILE
    if namer is None:
        namer = llm_naming.make_namer(cfg) or naming.TemplateNamer(cfg)
    digest = input_hash(cfg, namer.key)
    if (
        not force
        and inputs_file.exists()
        and all(p.exists() for p in outputs.values())
        and json.loads(inputs_file.read_text(encoding="utf-8")).get("hash") == digest
    ):
        logger.info("project: inputs unchanged; skipping (use --force to rebuild)")
        cached = json.loads(inputs_file.read_text(encoding="utf-8"))["summary"]
        return ProjectSummary.model_validate({**cached, "cached": True})

    goals = io.read_table(gold / "goals.parquet", Goal, validate=False).sort("goal_id")
    all_ids: list[str] = goals["goal_id"].to_list()
    views = {name: load_view(cfg, name, all_ids) for name in _view_names(cfg)}
    for name, view in views.items():
        logger.info("view %s: %s", name, f"{view.coverage} goals" if view else "missing")

    fused_all = fuse(views, cfg.fusion.weights)
    placed = np.linalg.norm(fused_all, axis=1) > 0
    if not placed.all():
        logger.warning(
            "%d goals have no vector in any fused view; left off the map", (~placed).sum()
        )
    goal_ids = [g for g, keep in zip(all_ids, placed, strict=True) if keep]
    fused = fused_all[placed]
    goals = goals.filter(pl.Series(placed))
    write_embeddings(cfg, FUSED_VIEW, goal_ids, fused, cfg.fusion.version)

    # Neighbours per view and fused, over the placed goals.
    k = cfg.neighbors.k
    nbr_rows: list[dict[str, object]] = []
    for name in cfg.neighbors.views:
        view = views.get(name)
        if view is not None:
            nbr_rows += _neighbor_rows(
                goal_ids, name, view.vectors[placed], view.present[placed], k
            )
    nbr_rows += _neighbor_rows(goal_ids, FUSED_VIEW, fused, np.ones(len(goal_ids), bool), k)
    io.write_table(
        pl.DataFrame(nbr_rows, schema=io.polars_schema(NeighborRow), orient="row"),
        outputs["neighbors"],
        NeighborRow,
    )

    xyz = layout.layout_3d(cfg, fused)
    labels = layout.cluster(cfg, fused)
    star_df = pl.DataFrame(
        {
            "goal_id": goal_ids,
            "x": xyz[:, 0],
            "y": xyz[:, 1],
            "z": xyz[:, 2],
            "cluster": labels,
            "brightness": stars.brightness(goals["xg"].to_numpy(), cfg.stars),
            "size": stars.size(goals["competition_stage"].to_list(), cfg.stars),
        }
    )
    io.write_table(star_df, outputs["stars"], StarRow)

    card_df = io.read_table(gold / "goal_cards.parquet", GoalCard, validate=False)
    wanted = set(goal_ids)
    cards = {
        row["goal_id"]: GoalCardContent.model_validate_json(row["card_json"])
        for row in card_df.iter_rows(named=True)
        if row["goal_id"] in wanted
    }
    try:
        constellations = _constellations(cfg, goal_ids, fused, labels, xyz, cards, namer)
    except LLMError as exc:
        logger.warning("constellation names: %s; using the template namer", exc)
        namer = naming.TemplateNamer(cfg)
        constellations = _constellations(cfg, goal_ids, fused, labels, xyz, cards, namer)
        # Recorded under the template key, so the next run tries the LLM again.
        digest = input_hash(cfg, namer.key)
    io.write_table(constellations, outputs["constellations"], ConstellationRow)

    summary = ProjectSummary(
        n_goals=len(goal_ids),
        n_clusters=len(constellations),
        noise_share=float((labels < 0).mean()) if len(labels) else 0.0,
        view_coverage={n: v.coverage for n, v in views.items() if v is not None},
    )
    inputs_file.write_text(
        json.dumps({"hash": digest, "summary": summary.model_dump()}, indent=2) + "\n",
        encoding="utf-8",
    )
    return summary

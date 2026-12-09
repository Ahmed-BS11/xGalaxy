"""The `xgalaxy export` stage: write the static web bundle.

Turns the gold tables and the project-stage outputs into the files described in
`docs/bundle_contract.md`, serialized only through the models in
`xgalaxy.export.contract`. Output is deterministic (sorted rows and vocabularies,
canonical JSON, rounded floats), so identical inputs give identical bytes and the
same content-hash version. The initial-load files are held under
`export.initial_load_budget_mb`; the stage fails rather than ship a slow page.
"""

from __future__ import annotations

import csv
import hashlib
import logging
import shutil
from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import polars as pl
from pydantic import BaseModel

from xgalaxy.config import Config
from xgalaxy.embed.base import embeddings_path, read_embeddings
from xgalaxy.export import contract as c
from xgalaxy.project.run import output_paths
from xgalaxy.project.schemas import ConstellationRow, NeighborRow, StarRow
from xgalaxy.transform import io
from xgalaxy.transform.schemas import Goal, GoalCard, GoalCardContent, GoalChainEvent

logger = logging.getLogger(__name__)

DESCRIPTIONS_TABLE = "goal_descriptions.parquet"
HIGHLIGHTS_HEADER = ("goal_id", "youtube_id", "start_s", "end_s")
# end_s was added later and is optional, so a file without the column still reads.
_HIGHLIGHTS_HEADERS = (HIGHLIGHTS_HEADER, HIGHLIGHTS_HEADER[:3])
_BYTES_PER_MB = 1_000_000


class BundleTooLargeError(RuntimeError):
    """The initial-load files exceed export.initial_load_budget_mb."""


@dataclass(frozen=True)
class ExportSummary:
    out_dir: Path
    version: str
    n_goals: int
    initial_bytes: int
    lazy_bytes: int
    files: dict[str, int]


def _round(values: Sequence[float] | np.ndarray, decimals: int) -> list[float]:
    return [round(float(v), decimals) for v in values]


def _json(model: BaseModel) -> bytes:
    return model.model_dump_json().encode("utf-8")


def _vocab(values: Sequence[str | None]) -> tuple[list[str], dict[str, int]]:
    vocab = sorted({v for v in values if v is not None})
    return vocab, {v: i for i, v in enumerate(vocab)}


def _load_descriptions(cfg: Config) -> dict[str, dict[str, Any]]:
    """Full-variant description rows by goal id; empty when descriptions are not built."""
    path = io.layer_dir(cfg, "gold") / DESCRIPTIONS_TABLE
    if not path.exists():
        logger.info("no %s; descriptions, tags and assisters left empty", DESCRIPTIONS_TABLE)
        return {}
    df = pl.read_parquet(
        path, columns=["goal_id", "variant", "text", "tags", "scorer", "assister", "source"]
    )
    df = df.filter(pl.col("variant") == "full")
    return {row["goal_id"]: row for row in df.iter_rows(named=True)}


@dataclass(frozen=True)
class HighlightRow:
    """One curated clip: a goal, its video and the goal moment within it."""

    goal_id: str
    youtube_id: str
    start_s: int
    end_s: int | None = None


def read_highlights(cfg: Config) -> list[HighlightRow]:
    """Rows of curation/highlights.csv; the file is created with its header if absent.

    `end_s` may be missing (older files) or blank (no clip end), both read as None.
    """
    path = cfg.resolve(cfg.paths.highlights_csv)
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(",".join(HIGHLIGHTS_HEADER) + "\n", encoding="utf-8")
        logger.info("created %s with its header only", path)
        return []
    with path.open(encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        if tuple(reader.fieldnames or ()) not in _HIGHLIGHTS_HEADERS:
            raise ValueError(f"{path}: header must be {','.join(HIGHLIGHTS_HEADER)}")
        rows = []
        for r in reader:
            end = (r.get("end_s") or "").strip()
            rows.append(
                HighlightRow(
                    goal_id=r["goal_id"].strip(),
                    youtube_id=r["youtube_id"].strip(),
                    start_s=int(r["start_s"]),
                    end_s=int(end) if end else None,
                )
            )
        return rows


class _Bundle:
    """Collects file bytes by bundle path before anything touches the disk."""

    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}

    def add(self, path: str, data: bytes) -> None:
        self.files[path] = data


def _star_rows(cfg: Config) -> pl.DataFrame:
    stars = io.read_table(output_paths(cfg)["stars"], StarRow, validate=False)
    # Constellations first (by id), field stars last, then goal id: a constellation's
    # goals share a few shards.
    return stars.with_columns(noise=pl.col("cluster") < 0).sort(["noise", "cluster", "goal_id"])


def _meta_and_names(
    cfg: Config,
    goal_ids: list[str],
    goals: pl.DataFrame,
    assisters: list[str | None],
    stars: pl.DataFrame,
    xyz: np.ndarray,
) -> tuple[c.Meta, c.Names]:
    dec = cfg.export.json_float_decimals
    g = {name: goals[name].to_list() for name in goals.columns}
    voc: dict[str, tuple[list[str], dict[str, int]]] = {
        "competition": _vocab(g["competition"]),
        "season": _vocab(g["season"]),
        "team": _vocab(g["team"] + g["opponent"]),
        "player": _vocab(g["player"] + assisters),
        "stage": _vocab(g["competition_stage"]),
        "technique": _vocab(g["technique"]),
        "body_part": _vocab(g["body_part"]),
        "play_pattern": _vocab(g["play_pattern"]),
        "shot_type": _vocab(g["shot_type"]),
    }

    def col(field: str, vocab: str | None = None) -> list[int]:
        index = voc[vocab or field][1]
        return [index[v] for v in g[field]]

    player_index = voc["player"][1]
    columns = c.GoalColumns(
        competition=col("competition"),
        season=col("season"),
        team=col("team"),
        opponent=col("opponent", "team"),
        player=col("player"),
        assister=[player_index[a] if a is not None else -1 for a in assisters],
        stage=col("competition_stage", "stage"),
        technique=col("technique"),
        body_part=col("body_part"),
        play_pattern=col("play_pattern"),
        shot_type=col("shot_type"),
        minute=g["minute"],
        xg=_round(g["xg"], dec),
        is_penalty=g["is_penalty"],
    )

    rows_of = {goal_id: i for i, goal_id in enumerate(goal_ids)}
    const_df = io.read_table(output_paths(cfg)["constellations"], ConstellationRow, validate=False)
    labels = stars["cluster"].to_numpy()
    constellations = []
    for r in const_df.sort("cluster").iter_rows(named=True):
        members = labels == r["cluster"]
        constellations.append(
            c.Constellation(
                id=r["cluster"],
                name=r["name"],
                blurb=r["blurb"],
                size=r["size"],
                centroid=tuple(_round(xyz[members].mean(axis=0), dec)),
                medoid=rows_of[r["medoid_id"]],
            )
        )
    meta = c.Meta(
        n_goals=len(goal_ids),
        radius=cfg.layout.radius,
        goal_ids=goal_ids,
        vocab=c.Vocab(**{k: v[0] for k, v in voc.items()}),
        goals=columns,
        constellations=constellations,
        noise_count=int((labels < 0).sum()),
    )

    counts: dict[tuple[str, str], int] = Counter()
    for field in ("competition", "team"):
        counts.update((field, v) for v in g[field])
    for scorer, assister in zip(g["player"], assisters, strict=True):
        counts[("player", scorer)] += 1
        if assister is not None and assister != scorer:
            counts[("player", assister)] += 1
    chips = [
        c.Chip(text=text, field=field, value=voc[field][1][text], count=n)  # type: ignore[arg-type]
        for (field, text), n in counts.items()
    ]
    chips.sort(key=lambda ch: (-len(ch.text), ch.text, ch.field))
    return meta, c.Names(chips=chips)


def _neighbors(cfg: Config, goal_ids: list[str]) -> c.Neighbors:
    rows_of = {goal_id: i for i, goal_id in enumerate(goal_ids)}
    df = io.read_table(output_paths(cfg)["neighbors"], NeighborRow, validate=False)
    views: dict[str, list[list[int]]] = {}
    for bundle_view, source in cfg.export.neighbor_views.items():
        lists: list[list[int]] = [[] for _ in goal_ids]
        sub = df.filter(pl.col("view") == source).sort(["goal_id", "rank"])
        for goal_id, nbr in zip(sub["goal_id"], sub["neighbor_id"], strict=True):
            if goal_id in rows_of and nbr in rows_of:
                lists[rows_of[goal_id]].append(rows_of[nbr])
        views[bundle_view] = lists
    return c.Neighbors(
        k=cfg.neighbors.k,
        sources=dict(cfg.export.neighbor_views),
        views=views,  # type: ignore[arg-type]
    )


def _shards(
    cfg: Config,
    goal_ids: list[str],
    goals: pl.DataFrame,
    descriptions: dict[str, dict[str, Any]],
) -> list[c.GoalShard]:
    dec = cfg.export.json_float_decimals
    gold = io.layer_dir(cfg, "gold")
    wanted = set(goal_ids)
    cards_df = io.read_table(gold / "goal_cards.parquet", GoalCard, validate=False)
    cards = {
        r["goal_id"]: GoalCardContent.model_validate_json(r["card_json"])
        for r in cards_df.iter_rows(named=True)
        if r["goal_id"] in wanted
    }
    chain_df = io.read_table(gold / "goal_chain.parquet", GoalChainEvent, validate=False)
    chains: dict[str, list[c.ReplayStep]] = defaultdict(list)
    for r in chain_df.sort(["goal_id", "seq"]).iter_rows(named=True):
        if r["goal_id"] not in wanted:
            continue
        chains[r["goal_id"]].append(
            c.ReplayStep(
                type=r["event_type"],
                player=r["player"],
                x0=round(r["x0"], dec),
                y0=round(r["y0"], dec),
                x1=round(r["x1"], dec),
                y1=round(r["y1"], dec),
                t=round(r["t_offset_s"], dec),
                pass_type=r["pass_type"],
                pass_height=r["pass_height"],
                cross=r["pass_cross"],
                through_ball=r["pass_through_ball"],
                cut_back=r["pass_cut_back"],
                under_pressure=r["under_pressure"],
            )
        )
    freeze_df = pl.read_parquet(gold / "goal_freeze.parquet")
    freezes: dict[str, list[c.FreezePlayer]] = defaultdict(list)
    # Stable order: the table's own row order within each goal.
    for r in freeze_df.iter_rows(named=True):
        if r["goal_id"] in wanted:
            freezes[r["goal_id"]].append(
                c.FreezePlayer(
                    source=r["source"],
                    player=r["player"],
                    teammate=r["teammate"],
                    keeper=r["keeper"],
                    actor=r["actor"],
                    x=round(r["x"], dec),
                    y=round(r["y"], dec),
                )
            )

    details = []
    for row, goal in enumerate(goals.iter_rows(named=True)):
        goal_id = goal["goal_id"]
        card = cards[goal_id].model_dump(exclude={"goal_id", "chain"})
        card["xg"] = round(card["xg"], dec)
        desc = descriptions.get(goal_id)
        details.append(
            c.GoalDetail(
                row=row,
                goal_id=goal_id,
                card=c.CardFacts(**card),
                description=desc["text"] if desc else None,
                description_source=desc["source"] if desc else None,
                tags=list(desc["tags"] or []) if desc else [],
                scorer=desc["scorer"] if desc else goal["player"],
                assister=desc["assister"] if desc else None,
                chain=chains[goal_id],
                shot_end=c.ShotEnd(
                    x=round(goal["end_x"], dec),
                    y=round(goal["end_y"], dec),
                    z=round(goal["end_z"], dec) if goal["end_z"] is not None else None,
                ),
                freeze=freezes[goal_id],
            )
        )
    size = cfg.export.goal_shard_size
    return [
        c.GoalShard(
            shard=s,
            rows=(start, min(start + size, len(details))),
            goals=details[start : start + size],
        )
        for s, start in enumerate(range(0, len(details), size))
    ]


def _search(cfg: Config, goal_ids: list[str]) -> tuple[bytes, c.SearchScale, c.SearchIds]:
    view = cfg.export.search_view
    model = cfg.semantic.embedding_model
    if not embeddings_path(cfg, view).exists():
        logger.warning("search view %s missing; the bundle has no search vectors", view)
        return (
            b"",
            c.SearchScale(model=model, view=view, dim=0, n=0, scales=[]),
            c.SearchIds(rows=[]),
        )
    ids, matrix = read_embeddings(cfg, view)
    rows_of = {goal_id: i for i, goal_id in enumerate(goal_ids)}
    pairs = sorted((rows_of[g], i) for i, g in enumerate(ids) if g in rows_of)
    rows = [r for r, _ in pairs]
    vectors = matrix[[i for _, i in pairs]] if pairs else np.zeros((0, matrix.shape[1]))
    q, scales = c.quantize_rows(vectors)
    logger.info("search: %d of %d goals have %s vectors", len(rows), len(goal_ids), view)
    # Scales keep more precision than other floats: they multiply every dot product.
    scale = c.SearchScale(
        model=model,
        view=view,
        dim=int(vectors.shape[1]),
        n=len(rows),
        scales=[float(f"{s:.6g}") for s in scales],
    )
    return q.tobytes(order="C"), scale, c.SearchIds(rows=rows)


def _highlights(cfg: Config, goal_ids: list[str]) -> c.Highlights:
    rows_of = {goal_id: i for i, goal_id in enumerate(goal_ids)}
    items = []
    for h in read_highlights(cfg):
        if h.goal_id not in rows_of:
            logger.warning("highlights: goal %s is not in the bundle; dropped", h.goal_id)
            continue
        items.append(
            c.Highlight(
                row=rows_of[h.goal_id],
                goal_id=h.goal_id,
                youtube_id=h.youtube_id,
                start_s=h.start_s,
                end_s=h.end_s,
            )
        )
    return c.Highlights(highlights=sorted(items, key=lambda h: h.row))


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _manifest(files: dict[str, bytes], n_goals: int, cfg: Config, n_shards: int) -> bytes:
    entries = {p: c.FileEntry(path=p, bytes=len(d), sha256=_sha(d)) for p, d in files.items()}
    version_src = "".join(f"{p}\t{entries[p].sha256}\n" for p in sorted(entries))
    version = _sha(version_src.encode("utf-8"))[:16]
    initial = [entries[p] for p in c.INITIAL_FILES if p != c.MANIFEST]
    lazy = [entries[p] for p in sorted(entries) if p not in c.INITIAL_FILES]
    others = sum(e.bytes for e in initial)
    # initial_bytes counts the manifest itself; iterate until its own size is stable.
    guess = 0
    while True:
        manifest = c.Manifest(
            version=version,
            n_goals=n_goals,
            goal_shard_size=cfg.export.goal_shard_size,
            n_shards=n_shards,
            initial=initial,
            lazy=lazy,
            initial_bytes=others + guess,
        )
        data = _json(manifest)
        if len(data) == guess:
            return data
        guess = len(data)


def _clear(out: Path) -> None:
    """Remove files of an earlier export (only bundle paths, never the folder itself)."""
    for name in (*c.INITIAL_FILES, c.HIGHLIGHTS):
        (out / name).unlink(missing_ok=True)
    for sub in (c.GOALS_DIR, "search"):
        shutil.rmtree(out / sub, ignore_errors=True)


def build_bundle(cfg: Config) -> dict[str, bytes]:
    """Every bundle file's bytes by path (manifest included)."""
    stars = _star_rows(cfg)
    goal_ids: list[str] = stars["goal_id"].to_list()
    gold = io.layer_dir(cfg, "gold")
    goals = io.read_table(gold / "goals.parquet", Goal, validate=False)
    order = pl.DataFrame({"goal_id": goal_ids, "_row": range(len(goal_ids))})
    goals = goals.join(order, on="goal_id", how="inner").sort("_row").drop("_row")
    if goals.height != len(goal_ids):
        raise ValueError("stars.parquet holds goals that gold/goals.parquet does not")
    descriptions = _load_descriptions(cfg)
    assisters = [descriptions.get(g, {}).get("assister") for g in goal_ids]
    xyz = stars.select("x", "y", "z").to_numpy().astype(np.float64)

    bundle = _Bundle()
    bundle.add(c.POINTS, c.pack_points(xyz))
    bundle.add(
        c.ATTRS,
        c.pack_attrs(
            stars["cluster"].to_numpy(), stars["brightness"].to_numpy(), stars["size"].to_numpy()
        ),
    )
    meta, names = _meta_and_names(cfg, goal_ids, goals, assisters, stars, xyz)
    bundle.add(c.META, _json(meta))
    bundle.add(c.NEIGHBORS, _json(_neighbors(cfg, goal_ids)))
    bundle.add(c.NAMES, _json(names))
    shards = _shards(cfg, goal_ids, goals, descriptions)
    for shard in shards:
        bundle.add(c.shard_name(shard.shard), _json(shard))
    vectors, scale, ids = _search(cfg, goal_ids)
    bundle.add(c.SEARCH_VECTORS, vectors)
    bundle.add(c.SEARCH_SCALE, _json(scale))
    bundle.add(c.SEARCH_IDS, _json(ids))
    bundle.add(c.HIGHLIGHTS, _json(_highlights(cfg, goal_ids)))
    bundle.add(c.MANIFEST, _manifest(bundle.files, len(goal_ids), cfg, len(shards)))
    return bundle.files


def export_bundle(cfg: Config, out_dir: Path | None = None) -> ExportSummary:
    """Build, check the initial-load budget, then write the bundle to disk."""
    if not output_paths(cfg)["stars"].exists():
        raise FileNotFoundError("no gold/stars.parquet; run `xgalaxy project` first")
    files = build_bundle(cfg)
    manifest = c.Manifest.model_validate_json(files[c.MANIFEST])
    for path in sorted(files):
        logger.info(
            "%-24s %10d bytes%s",
            path,
            len(files[path]),
            " (initial)" if path in c.INITIAL_FILES else "",
        )
    budget = cfg.export.initial_load_budget_mb * _BYTES_PER_MB
    logger.info(
        "initial load %.3f MB of %.1f MB budget; lazy %.3f MB",
        manifest.initial_bytes / _BYTES_PER_MB,
        cfg.export.initial_load_budget_mb,
        sum(e.bytes for e in manifest.lazy) / _BYTES_PER_MB,
    )
    if manifest.initial_bytes >= budget:
        raise BundleTooLargeError(
            f"initial load {manifest.initial_bytes} bytes >= budget {int(budget)} bytes"
        )
    out = out_dir or cfg.resolve(cfg.paths.web_data_dir)
    out.mkdir(parents=True, exist_ok=True)
    _clear(out)
    for path, data in files.items():
        target = out / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    logger.info("bundle %s written to %s", manifest.version, out)
    return ExportSummary(
        out_dir=out,
        version=manifest.version,
        n_goals=manifest.n_goals,
        initial_bytes=manifest.initial_bytes,
        lazy_bytes=sum(e.bytes for e in manifest.lazy),
        files={p: len(d) for p, d in files.items()},
    )

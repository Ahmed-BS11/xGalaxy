"""Finish view: how the ball reached the scorer and how it was struck and placed.

A deterministic sentence per goal, embedded with the semantic model: the
technique and body part, the set-piece shot type, the delivery (pass height,
cross, through ball, cut-back), the scorer's own touches before the shot, the
distance and angle, and where the ball went in the goal mouth. It names no
player, team, competition, date or score, so neighbours in this view share a
finish rather than a club or a season (the LLM descriptions are dominated by
those names). Shared sentence structure gives every pair a high cosine, so the
vectors are mean-centred before normalizing, which leaves the words that
differ to drive similarity.

The geometry view never sees technique, body part, play pattern or shot type;
this view states the first two and the shot type on purpose, and the eval marks
those labels as stated for it (see `eval.stated_labels`).
"""

from __future__ import annotations

import hashlib
import json
import logging
import math
from collections.abc import Sequence
from pathlib import Path

import numpy as np

from xgalaxy.config import Config, FinishConfig
from xgalaxy.describe.generate import load_cards
from xgalaxy.embed import semantic
from xgalaxy.embed.base import EMBEDDINGS_DIR, EmbedOptions, embeddings_path, l2_normalize
from xgalaxy.embed.base import write_embeddings as write_view
from xgalaxy.transform import io
from xgalaxy.transform.gold import TABLE_FILES
from xgalaxy.transform.schemas import CardChainStep, Goal, GoalCardContent

logger = logging.getLogger(__name__)

VIEW = "finish"
MANIFEST_NAME = "finish_inputs.json"

# StatsBomb techniques in plain words: a name, and a gloss with the words people search for.
TECHNIQUE_PHRASES: dict[str, tuple[str, str]] = {
    "Normal": ("", ""),
    "Half Volley": ("half-volley", "struck as the ball bounced"),
    "Volley": ("volley", "struck in the air before the ball landed"),
    "Lob": ("chip", "lobbed over the goalkeeper"),
    "Overhead Kick": ("overhead kick", "an acrobatic bicycle kick"),
    "Diving Header": ("diving header", ""),
    "Backheel": ("backheel", "a flick with the heel"),
}
BODY_PHRASES: dict[str, str] = {
    "Right Foot": "right foot",
    "Left Foot": "left foot",
    "Head": "head",
    "Other": "body",
}
SHOT_TYPE_PHRASES: dict[str, str] = {
    "Penalty": "penalty kick",
    "Free Kick": "direct free kick",
    "Corner": "direct corner",
}
# Goal mouth on StatsBomb's pitch: x = 120, y from 36 to 44; the scorer faces +x,
# so a smaller y is their left.
GOAL_X, POST_LOW_Y, POST_HIGH_Y = 120.0, 36.0, 44.0
RUN_EVENTS = ("Carry", "Dribble")


def _metres(cfg: Config, dx: float, dy: float) -> float:
    return math.hypot(dx, dy) * cfg.eval.metres_per_unit


def _opening(card: GoalCardContent) -> str:
    """'Volley with the left foot, struck in the air ...', 'Header', 'Penalty kick with ...'."""
    name, gloss = TECHNIQUE_PHRASES.get(card.technique, (card.technique.lower(), ""))
    set_piece = SHOT_TYPE_PHRASES.get(card.shot_type)
    if set_piece:
        name = f"{set_piece}, {name}" if name else set_piece
    elif not name:
        name = "header" if card.body_part == "Head" else "shot"
    if card.body_part != "Head" or "header" not in name:
        name += f" with the {BODY_PHRASES.get(card.body_part, card.body_part.lower())}"
    if gloss:
        name += f", {gloss}"
    return name[0].upper() + name[1:]


def _delivery(steps: Sequence[CardChainStep], scorer: str) -> str:
    """How the ball reached the scorer: the last pass of the move, if they received it."""
    passes = [i for i, s in enumerate(steps) if s.type == "Pass"]
    if not passes:
        return "no pass before it"
    last = steps[passes[-1]]
    if last.player == scorer or any(s.player != scorer for s in steps[passes[-1] + 1 :]):
        return "a loose ball"
    height = (last.pass_height or "").lower().replace(" pass", "")
    if last.cut_back:
        return "a cut-back"
    if last.through_ball:
        return "a through ball"
    if last.cross:
        return f"a {height} cross" if height else "a cross"
    return f"a {height} pass" if height else "a pass"


def _touches(cfg: Config, steps: Sequence[CardChainStep], scorer: str, run_min_m: float) -> str:
    """The scorer's own play since the last pass: first time, a dribble or a run."""
    passes = [i for i, s in enumerate(steps) if s.type == "Pass"]
    own = steps[passes[-1] + 1 :] if passes else steps
    own = [s for s in own if s.player == scorer and s.type in RUN_EVENTS]
    if not own:
        return "first time"
    dribbled = any(s.type == "Dribble" for s in own)
    run = sum(_metres(cfg, s.end[0] - s.start[0], s.end[1] - s.start[1]) for s in own)
    parts = []
    if dribbled:
        parts.append("after dribbling past a defender")
    if run >= run_min_m:
        parts.append("after a long run with the ball")
    return " and ".join(parts) if parts else "after a touch to control it"


def _where(cfg: Config, fin: FinishConfig, start: tuple[float, float]) -> str:
    """'from about 10 metres, central' / 'from a tight angle on the left'."""
    dx = max(GOAL_X - start[0], 0.0)
    dy = start[1] - (POST_LOW_Y + POST_HIGH_Y) / 2
    dist = _metres(cfg, dx, dy)
    step = fin.distance_step_m
    rounded = max(step, round(dist / step) * step)
    angle = math.degrees(math.atan2(abs(dy), dx)) if dx > 0 else 90.0
    side = "left" if dy < 0 else "right"
    if angle < fin.central_angle_deg:
        place = "central"
    elif angle > fin.tight_angle_deg:
        place = f"from a tight angle on the {side}"
    else:
        place = f"from the {side}"
    return f"from about {rounded:.0f} metres, {place}"


def _placement(fin: FinishConfig, end_y: float, end_z: float | None) -> str:
    """Where the ball crossed the line, from the scorer's point of view."""
    third = (POST_HIGH_Y - POST_LOW_Y) / 3
    if end_y < POST_LOW_Y + third:
        across = "left"
    elif end_y > POST_HIGH_Y - third:
        across = "right"
    else:
        across = "middle"
    if end_z is None:
        return f"into the {across} of the goal"
    height = "low" if end_z < fin.low_z else "high" if end_z > fin.high_z else "mid-height"
    if across == "middle":
        return f"{height} through the middle of the goal"
    return f"{height} into the {across} side of the goal"


def finish_text(cfg: Config, card: GoalCardContent, end_y: float, end_z: float | None) -> str:
    """One sentence about the finish; no names, teams, competition, date or score."""
    fin = cfg.finish
    shot = card.chain[-1]
    before = card.chain[:-1]
    parts = [_opening(card)]
    if card.shot_type in SHOT_TYPE_PHRASES:
        parts.append(_where(cfg, fin, shot.start))
    else:
        touches = _touches(cfg, before, card.player, fin.run_min_m)
        parts.append(f"from {_delivery(before, card.player)}, {touches}")
        parts.append(_where(cfg, fin, shot.start))
    parts.append(_placement(fin, end_y, end_z))
    return ", ".join(parts) + "."


def load_texts(cfg: Config, limit: int | None = None) -> tuple[list[str], list[str]]:
    """Goal ids (gold card order) and their finish texts."""
    cards = load_cards(cfg, limit)
    goals = io.read_table(io.layer_dir(cfg, "gold") / TABLE_FILES["goals"], Goal, validate=False)
    end = {
        r["goal_id"]: (r["end_y"], r["end_z"])
        for r in goals.select("goal_id", "end_y", "end_z").iter_rows(named=True)
    }
    ids = [c.goal_id for c in cards]
    texts = [finish_text(cfg, c, *end[c.goal_id]) for c in cards]
    return ids, texts


def centre(vectors: np.ndarray) -> np.ndarray:
    """Subtract the mean vector and re-normalize: the shared sentence frame cancels out."""
    if len(vectors) < 2:
        return l2_normalize(vectors)
    return l2_normalize(vectors - vectors.mean(axis=0, keepdims=True))


def _manifest_path(cfg: Config) -> Path:
    return io.layer_dir(cfg, "gold") / EMBEDDINGS_DIR / MANIFEST_NAME


def _input_hash(cfg: Config, ids: Sequence[str], texts: Sequence[str]) -> str:
    digest = hashlib.sha256()
    settings = json.dumps(cfg.finish.model_dump(), sort_keys=True)
    for part in (cfg.semantic.embedding_model, settings, *ids, *texts):
        digest.update(part.encode("utf-8"))
        digest.update(b"\0")
    return digest.hexdigest()


def run(cfg: Config, opts: EmbedOptions) -> None:
    """`xgalaxy embed --view finish [--limit N] [--force]`; no LLM, so --dry-run only logs."""
    ids, texts = load_texts(cfg, opts.limit)
    logger.info("finish view: %s goals; e.g. %r", len(ids), texts[0] if texts else None)
    if opts.dry_run:
        logger.info("finish view needs no LLM call; nothing to estimate")
        return
    key = _input_hash(cfg, ids, texts)
    manifest = _manifest_path(cfg)
    unchanged = manifest.is_file() and manifest.read_text(encoding="utf-8").strip() == key
    if not opts.force and unchanged and embeddings_path(cfg, VIEW).is_file():
        logger.info("finish: unchanged, skipping (%s goals)", len(ids))
        return
    vectors = semantic.make_encoder(cfg).encode(texts, cfg.semantic.embed_batch_size)
    matrix = l2_normalize(vectors.astype(np.float64))
    if cfg.finish.centre:
        matrix = centre(matrix)
    write_view(cfg, VIEW, ids, matrix, cfg.finish.version)
    manifest.write_text(key + "\n", encoding="utf-8")
    logger.info("finish: wrote %s vectors", len(ids))

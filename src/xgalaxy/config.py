"""Typed loader for configs/default.yaml.

Every tunable number lives in the YAML file; code reads it through `load_config()`.
CLI flags override values with dotted keys, e.g. `--set neighbors.k=20`.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CONFIG_PATH = REPO_ROOT / "configs" / "default.yaml"


class _Section(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class PathsConfig(_Section):
    data_dir: Path
    web_data_dir: Path
    reports_dir: Path
    eval_dir: Path
    search_queries: Path
    highlights_csv: Path
    decisions_md: Path


class SourceConfig(_Section):
    repo_url: str
    commit: str | None
    clone_dir: Path
    sparse_paths: list[str]


class CurationConfig(_Section):
    competition_genders: list[str]


class ExtractionConfig(_Section):
    chain_event_types: list[str]
    max_chain_events: int
    max_chain_seconds: float
    exclude_periods: list[int]
    pitch_length: float
    pitch_width: float
    non_goal_shots_threshold: int


class GeometryConfig(_Section):
    path_points: int
    path_weight: float
    scalar_weight: float
    pca_dims: int
    cutback_min_x: float
    version: str


class SemanticConfig(_Section):
    embedding_model: str
    browser_model_dtype: str
    parity_min_cosine: float
    prompt_version: str
    llm_provider: str
    description_model: str
    naming_model: str
    version: str
    cache_dir: Path
    max_retries: int
    retry_base_delay_s: float
    retry_max_delay_s: float
    cards_per_request: int
    max_output_tokens_per_card: int
    requests_per_minute: float
    requests_per_day: int
    input_price_per_mtok: float
    output_price_per_mtok: float
    description_max_sentences: int
    estimate_chars_per_token: float
    estimate_output_tokens_per_card: int
    embed_batch_size: int
    cost_approval_usd: float


class FinishConfig(_Section):
    version: str
    centre: bool
    distance_step_m: float
    central_angle_deg: float
    tight_angle_deg: float
    run_min_m: float
    low_z: float
    high_z: float


class FusionConfig(_Section):
    weights: dict[str, float]
    version: str


class NeighborsConfig(_Section):
    k: int
    views: list[str]


class LayoutConfig(_Section):
    n_components: int
    n_neighbors: int
    min_dist: float
    metric: str
    radius: float
    legacy_pipeline: bool


class ClusteringConfig(_Section):
    umap_dims: int
    umap_n_neighbors: int
    umap_min_dist: float
    min_cluster_size: int
    min_samples: int | None
    max_cluster_size: int | None
    naming_sample: int
    naming_provider: Literal["llm", "template"]
    naming_prompt_version: str
    naming_clusters_per_request: int
    naming_dominant_share: float
    naming_close_range: float
    naming_long_range: float
    naming_side_band: float
    naming_mouth_band: float


class StarsConfig(_Section):
    min_brightness: float
    knockout_size: float
    final_size: float
    league_stages: list[str]
    final_stages: list[str]


class ExportConfig(_Section):
    initial_load_budget_mb: float
    goal_shard_size: int
    json_float_decimals: int
    search_view: str
    neighbor_views: dict[Literal["geometry", "semantic", "finish", "fused"], str]


class EvalConfig(_Section):
    k: int
    metres_per_unit: float
    long_range_m: float
    team_move_min_passes: int
    solo_run_min_m: float
    solo_run_max_passes: int
    rerun_tolerance: float
    search_precision_target: float
    showcase_goal_ids: list[str]
    showcase_neighbours: int
    figure_dpi: int
    stated_labels: dict[str, list[str]]
    set_piece_patterns: list[str]


class Config(_Section):
    seed: int
    paths: PathsConfig
    source: SourceConfig
    curation: CurationConfig
    extraction: ExtractionConfig
    geometry: GeometryConfig
    semantic: SemanticConfig
    finish: FinishConfig
    fusion: FusionConfig
    neighbors: NeighborsConfig
    layout: LayoutConfig
    clustering: ClusteringConfig
    stars: StarsConfig
    export: ExportConfig
    eval: EvalConfig

    def resolve(self, path: Path) -> Path:
        """Resolve a config path relative to the repo root."""
        return path if path.is_absolute() else REPO_ROOT / path


def _apply_override(raw: dict[str, Any], dotted_key: str, value: str) -> None:
    keys = dotted_key.split(".")
    node: Any = raw
    for key in keys[:-1]:
        if not isinstance(node, dict) or key not in node:
            raise KeyError(f"Unknown config key: {dotted_key}")
        node = node[key]
    if not isinstance(node, dict) or keys[-1] not in node:
        raise KeyError(f"Unknown config key: {dotted_key}")
    node[keys[-1]] = yaml.safe_load(value)


def parse_overrides(items: list[str] | None) -> dict[str, str]:
    """Parse `key=value` strings from the CLI into a dict."""
    overrides: dict[str, str] = {}
    for item in items or []:
        if "=" not in item:
            raise ValueError(f"Override must look like key=value, got: {item!r}")
        key, value = item.split("=", 1)
        overrides[key.strip()] = value.strip()
    return overrides


def load_config(path: Path | None = None, overrides: dict[str, str] | None = None) -> Config:
    """Load the YAML config, apply dotted-key overrides and validate it."""
    config_path = path or DEFAULT_CONFIG_PATH
    raw = yaml.safe_load(config_path.read_text(encoding="utf-8"))
    for key, value in (overrides or {}).items():
        _apply_override(raw, key, value)
    return Config.model_validate(raw)

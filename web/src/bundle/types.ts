/**
 * TypeScript mirror of the web bundle contract (docs/bundle_contract.md).
 *
 * Field names and nesting follow the Pydantic models in
 * src/xgalaxy/export/contract.py one to one, so a contract change shows up
 * here as a type error rather than as a silent undefined at runtime.
 */

/** Contract version this site was built for; the manifest must match it. */
export const CONTRACT_VERSION = 2;

/** Uint16 cluster value of an unclustered "field star" in attrs.bin. */
export const NOISE_CLUSTER = 0xffff;
export const BRIGHTNESS_SCALE = 255;
export const SIZE_SCALE = 100;

export const INITIAL_FILES = {
  points: "points.bin",
  attrs: "attrs.bin",
  meta: "meta.json",
  neighbors: "neighbors.json",
  names: "names.json",
} as const;

export const LAZY_FILES = {
  searchVectors: "search/vectors.i8.bin",
  searchScale: "search/scale.json",
  searchIds: "search/ids.json",
  highlights: "highlights.json",
} as const;

export function shardPath(shard: number): string {
  return `goals/${String(shard).padStart(4, "0")}.json`;
}

export interface FileEntry {
  path: string;
  bytes: number;
  sha256: string;
}

export interface Manifest {
  contract: number;
  version: string;
  n_goals: number;
  goal_shard_size: number;
  n_shards: number;
  initial: FileEntry[];
  lazy: FileEntry[];
  initial_bytes: number;
}

export interface Vocab {
  competition: string[];
  season: string[];
  team: string[];
  player: string[];
  stage: string[];
  technique: string[];
  body_part: string[];
  play_pattern: string[];
  shot_type: string[];
}

export interface GoalColumns {
  competition: number[];
  season: number[];
  team: number[];
  opponent: number[];
  player: number[];
  /** Index into vocab.player; -1 when unassisted or unknown. */
  assister: number[];
  stage: number[];
  technique: number[];
  body_part: number[];
  play_pattern: number[];
  shot_type: number[];
  minute: number[];
  xg: number[];
  is_penalty: boolean[];
}

export interface Constellation {
  id: number;
  name: string;
  blurb: string;
  size: number;
  centroid: [number, number, number];
  medoid: number;
}

export interface Meta {
  n_goals: number;
  radius: number;
  goal_ids: string[];
  vocab: Vocab;
  goals: GoalColumns;
  constellations: Constellation[];
  noise_count: number;
}

export type NeighborView = "geometry" | "semantic" | "finish" | "fused";
export const NEIGHBOR_VIEWS: readonly NeighborView[] = ["geometry", "semantic", "finish", "fused"];

export interface Neighbors {
  k: number;
  sources: Record<NeighborView, string>;
  views: Record<NeighborView, number[][]>;
}

export type ChipField = "competition" | "team" | "player";

export interface Chip {
  text: string;
  field: ChipField;
  value: number;
  count: number;
}

export interface Names {
  chips: Chip[];
}

export type GameState = string;

export interface CardFacts {
  competition: string;
  season: string;
  competition_stage: string;
  date: string;
  team: string;
  opponent: string;
  player: string;
  minute: number;
  score_before: [number, number];
  score_after: [number, number];
  final_score: [number, number];
  game_state: GameState;
  is_winning_goal: boolean;
  xg: number;
  technique: string;
  body_part: string;
  shot_type: string;
  play_pattern: string;
  set_piece_origin: string | null;
  is_penalty: boolean;
  chain_duration_s: number;
  n_passes: number;
}

export type StepType = "Pass" | "Carry" | "Dribble" | "Shot";

export interface ReplayStep {
  type: StepType;
  player: string | null;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Seconds relative to the goal shot (shot = 0, earlier steps negative). */
  t: number;
  pass_type: string | null;
  pass_height: string | null;
  cross: boolean;
  through_ball: boolean;
  cut_back: boolean;
  under_pressure: boolean;
}

export interface ShotEnd {
  x: number;
  y: number;
  z: number | null;
}

export interface FreezePlayer {
  source: "shot" | "360";
  player: string | null;
  teammate: boolean;
  keeper: boolean;
  actor: boolean;
  x: number;
  y: number;
}

export interface GoalDetail {
  row: number;
  goal_id: string;
  card: CardFacts;
  description: string | null;
  description_source: "llm" | "template" | null;
  tags: string[];
  scorer: string;
  assister: string | null;
  chain: ReplayStep[];
  shot_end: ShotEnd;
  freeze: FreezePlayer[];
}

export interface GoalShard {
  shard: number;
  rows: [number, number];
  goals: GoalDetail[];
}

export interface SearchScale {
  model: string;
  view: string;
  dim: number;
  n: number;
  scales: number[];
}

export interface SearchIds {
  rows: number[];
}

export interface Highlight {
  row: number;
  goal_id: string;
  youtube_id: string;
  start_s: number;
  /** Clip end (s); optional within contract 1, so bundles exported before it omit the key. */
  end_s?: number | null;
}

export interface Highlights {
  highlights: Highlight[];
}

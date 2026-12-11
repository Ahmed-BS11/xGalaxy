# Web bundle contract

`uv run xgalaxy export` writes the static bundle the site reads, by default to
`web/public/data/` (`paths.web_data_dir`). This page is the contract between the
pipeline and the frontend. Its executable form is `src/xgalaxy/export/contract.py`:
every JSON file is serialized through a frozen Pydantic model defined there, and the
binary files are packed by helpers defined there. Change both together and bump
`CONTRACT_VERSION` on any breaking change.

A small bundle built by the real exporter from the 3-match test fixture is committed in
`tests/fixtures/bundle/` (see its README) so the frontend can be developed and tested
without the full data. The full-data bundle in `web/public/data/` is gitignored.

## Conventions

- **Rows.** Every goal has a *row* `i` in `[0, n_goals)`; `meta.goal_ids[i]` is its
  StatsBomb shot uuid. Every per-goal array (binary or JSON) is in row order, and every
  cross-reference (neighbours, search ids, medoids, highlights) is a row, not a uuid.
  Rows are grouped by constellation (cluster id ascending, field stars last, then goal
  id), so the goals of one constellation share a few goal shards.
- **Binary files are little-endian.** JS typed arrays use the platform byte order, which
  is little-endian on every browser target; a big-endian client would need a DataView.
- **JSON** is UTF-8, compact (no spaces), keys in model field order, floats rounded to
  `export.json_float_decimals` places (3), so identical inputs give identical bytes.
- **Pitch units.** Coordinates in goal shards are StatsBomb pitch units, 120 x 80, with
  the scoring team attacking toward x = 120 (goal mouth at x = 120, y in [36, 44]).
- **Versioning by content hash.** `manifest.json` lists every file with its byte size
  and sha256, and `version` = the first 16 hex chars of sha256 over
  `"{path}\t{sha256}\n"` for every file except the manifest, sorted by path. Fetch
  `manifest.json` with `cache: "no-cache"` and every other file as `{path}?v={version}`,
  so a new export never mixes with a cached old one, and an unchanged export keeps its
  cache. Check `manifest.contract` against the contract version the site was built for.

## Files

### Loaded at start (initial load, < `export.initial_load_budget_mb` = 3 MB in total)

The exporter fails if `manifest.initial_bytes` (these six files, the manifest included)
reaches the budget; it logs every file's size.

| File | Type | Content |
|---|---|---|
| `manifest.json` | JSON `Manifest` | contract, version, n_goals, goal_shard_size, n_shards, file lists, initial_bytes |
| `points.bin` | Float32 LE, `n_goals x 3` | star positions `x0,y0,z0,x1,…`, centred, max norm = `meta.radius` (100) |
| `attrs.bin` | 3 blocks, `4 x n_goals` bytes | cluster, brightness, size (below) |
| `meta.json` | JSON `Meta` | goal ids, vocabularies, per-goal filter columns, constellations |
| `neighbors.json` | JSON `Neighbors` | top-k rows per goal for geometry, semantic, finish, fused |
| `names.json` | JSON `Names` | search chips: competition, team and player names |

`attrs.bin` layout (Uint16 block first so it starts 2-byte aligned):

| Bytes | dtype | Meaning |
|---|---|---|
| `[0, 2n)` | Uint16 LE | cluster id = `meta.constellations[*].id`; `65535` = field star (HDBSCAN noise) |
| `[2n, 3n)` | Uint8 | brightness x 255; brightness = clip(1 − xG, `stars.min_brightness`, 1) |
| `[3n, 4n)` | Uint8 | size multiplier x 100 (100 = normal; knockout and final goals larger, `stars.*`) |

```js
const cluster = new Uint16Array(buf, 0, n);
const brightness = new Uint8Array(buf, 2 * n, n);   // / 255
const size = new Uint8Array(buf, 3 * n, n);         // / 100
```

`meta.json`:

```jsonc
{
  "n_goals": 7244, "radius": 100.0,
  "goal_ids": ["uuid", …],                       // row order
  "vocab": {                                     // sorted value lists
    "competition": […], "season": […], "team": […], "player": […], "stage": […],
    "technique": […], "body_part": […], "play_pattern": […], "shot_type": […]
  },
  "goals": {                                     // columns, each of length n_goals
    "competition": [int], "season": [int], "team": [int], "opponent": [int],  // → vocab
    "player": [int], "assister": [int],          // → vocab.player; assister −1 = none/unknown
    "stage": [int], "technique": [int], "body_part": [int], "play_pattern": [int],
    "shot_type": [int], "minute": [int], "xg": [float], "is_penalty": [bool]
  },
  "constellations": [                            // sorted by id
    {"id": 0, "name": "≤ 3 words", "blurb": "≤ 20 words", "size": 31,
     "centroid": [x, y, z], "medoid": row}
  ],
  "noise_count": 812
}
```

The hover card (player, teams, competition, minute, xG, technique) renders from
`meta.json` alone; the replay needs the goal's shard. Filters (competition, season,
team, player, technique, play pattern) compare the column against vocab indexes.

`neighbors.json`:

```jsonc
{
  "k": 10,
  "sources": {"geometry": "geometry", "semantic": "semantic_masked", "finish": "finish", "fused": "fused"},
  "views": {"geometry": [[row, …k], …n], "semantic": [[…], …], "finish": [[…], …], "fused": [[…], …]}
}
```

Cosine kNN, nearest first, the goal itself excluded. A goal with no vector in a view
has an empty list in that view (e.g. while semantic vectors cover only part of the
goals). `sources` names the embedding behind each view (`export.neighbor_views`).
Contract 2 added the `finish` view (how the ball was struck and placed); a site built
for contract 2 refuses a contract 1 bundle, which has no such view.

`names.json`:

```jsonc
{"chips": [{"text": "Lionel Andrés Messi Cuccittini", "field": "player", "value": 812, "count": 412}, …]}
```

Sorted by text length descending, then text, so a greedy matcher takes the longest
name first. Match case-insensitively on whole words. `value` indexes
`meta.vocab[field]`. A player chip selects goals the player scored or assisted
(`goals.player` or `goals.assister`), a team chip goals scored by that team, a
competition chip that competition's goals. Names are StatsBomb's full names.

### Lazy

| File | Type | Fetched |
|---|---|---|
| `goals/{shard:04d}.json` | JSON `GoalShard` | on first hover of a goal in the shard |
| `search/vectors.i8.bin` | Int8, `n x dim` row-major | on first search focus |
| `search/scale.json` | JSON `SearchScale` | with the vectors |
| `search/ids.json` | JSON `SearchIds` | with the vectors |
| `highlights.json` | JSON `Highlights` | once, right after the initial load (small; marks stars with a clip) |

**Goal shards.** Row `i` lives in shard `floor(i / manifest.goal_shard_size)`, at
position `i − shard * goal_shard_size` of `goals`.

```jsonc
{
  "shard": 0, "rows": [0, 100],                  // [first, last + 1)
  "goals": [{
    "row": 0, "goal_id": "uuid",
    "card": {                                    // gold goal card without its chain
      "competition": "…", "season": "…", "competition_stage": "…", "date": "YYYY-MM-DD",
      "team": "…", "opponent": "…", "player": "…", "minute": 63,
      "score_before": [1, 0], "score_after": [2, 0], "final_score": [3, 1],
      "game_state": "extends lead", "is_winning_goal": false, "xg": 0.084,
      "technique": "Normal", "body_part": "Left Foot", "shot_type": "Open Play",
      "play_pattern": "Regular Play", "set_piece_origin": null, "is_penalty": false,
      "chain_duration_s": 12.4, "n_passes": 5
    },
    "description": "1–2 sentences" | null,      // full variant; null until descriptions exist
    "description_source": "llm" | "template" | null,
    "tags": ["…"],                               // vocabulary tags of the full variant
    "scorer": "…", "assister": "…" | null,
    "chain": [{                                  // ordered, the last step is the goal shot
      "type": "Pass" | "Carry" | "Dribble" | "Shot", "player": "…" | null,
      "x0": 60.1, "y0": 40.0, "x1": 80.2, "y1": 30.5,  // dribbles: end = start
      "t": -8.2,                                 // seconds before the shot (shot = 0)
      "pass_type": null, "pass_height": "Ground Pass",
      "cross": false, "through_ball": false, "cut_back": false, "under_pressure": false
    }],
    "shot_end": {"x": 120.0, "y": 38.2, "z": 0.6},  // z null when unrecorded
    "freeze": [{                                 // players at the shot
      "source": "shot" | "360", "player": "…" | null,  // only "shot" frames name players
      "teammate": true, "keeper": false, "actor": false, "x": 102.0, "y": 35.1
    }]
  }]
}
```

Replay: an earlier `Shot` step in the chain is an attempt in the same possession
(blocked, saved, rebound), not the goal. Passes are solid lines `(x0,y0)→(x1,y1)`, carries dashed, dribbles marked at
`(x0,y0)`, the shot an arrow from its `(x0,y0)` to `shot_end`; `t` spaces the steps on
the timeline. Freeze-frame players fade in at the end; prefer `source == "360"` rows
when present (wider view), else the `shot` rows.

**Search.** `vectors.i8.bin` holds the full-variant semantic vectors
(`export.search_view`), quantized per row: `q = rint(v / s)` with
`s = max|v| / 127`. For a unit-norm float query `u`, `cosine(u, row j) ≈
scales[j] * Σ u·q_j`. Vector `j` belongs to bundle row `ids.rows[j]`; goals without a
full-variant vector are not searchable. With no vectors (`n = 0`) the file is empty.

```jsonc
// search/scale.json
{"model": "jinaai/jina-embeddings-v2-base-en", "view": "semantic_full", "dim": 768, "n": 7244, "scales": [float]}
// search/ids.json
{"rows": [int]}
```

**Highlights.** From `curation/highlights.csv` (`goal_id,youtube_id,start_s,end_s`);
`end_s` is optional (the column may be missing or blank). Rows with a goal id that is
not in the bundle are dropped with a warning; `end_s <= start_s` fails the export.

```jsonc
{"highlights": [{"row": 12, "goal_id": "uuid", "youtube_id": "…", "start_s": 42, "end_s": 55}]}
// "end_s": null when the clip has no end. Added within contract 1: readers must treat
// a missing key like null.
```

- Side panel: `https://www.youtube-nocookie.com/embed/{youtube_id}?start={start_s}`,
  plus a link to `https://www.youtube.com/watch?v={youtube_id}&t={start_s}s`.
- Hover preview (muted, looping, no controls): `…/embed/{youtube_id}?start={start_s}&end={end}&autoplay=1&mute=1&loop=1&playlist={youtube_id}&controls=0&playsinline=1&modestbranding=1&rel=0`,
  with `end = end_s ?? start_s + clipFallbackS` (`web/src/settings.ts`). The site
  fetches this file once after the initial load, to mark the stars that have a clip.

## Determinism

The same gold tables, embeddings, config and seed give byte-identical files and the same
`version`: rows and vocabularies are sorted, JSON is canonical, UMAP runs with
`random_state = seed` (which forces single-threaded optimisation), HDBSCAN and the
exact kNN are deterministic. `tests/test_export.py` exports twice and compares hashes.

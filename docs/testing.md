# Testing

Tests run in tiers, from cheapest to most expensive. Only the first runs in CI.

| Tier | Command | Needs | When |
|---|---|---|---|
| Unit + fixture pipeline | `uv run pytest` | Nothing: offline, uses `tests/fixtures/statsbomb/` (3 matches) | Every push (CI), before every commit |
| Slow | `uv run pytest -m slow` | Downloaded models (e.g. the jina embedding parity test) | Locally, when touching embeddings |
| Full data | `uv run xgalaxy all` | The StatsBomb open-data clone (several GB, gitignored under `data/`) | Locally, when a milestone needs it |

Coverage is reported on every run (`--cov-report=term-missing`); `fail_under` in `pyproject.toml` only ever goes up.

## Markers

| Marker | Means | Select with |
|---|---|---|
| `slow` | Needs downloaded models or large data; deselected by default | `uv run pytest -m slow` |

## Fixtures

- `tests/fixtures/statsbomb/`: raw open-data JSON for 3 matches, mirroring `open-data/data/`. See its README for why each match was chosen (shootout, own goal, women's in-game penalty, 360 / no 360).
- LLM calls are never made in tests; later milestones add recorded responses under `tests/fixtures/`.

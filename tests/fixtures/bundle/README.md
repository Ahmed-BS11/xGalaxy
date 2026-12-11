# Web bundle fixture

A complete web bundle (`docs/bundle_contract.md`) for the 7 goals of the 3-match
StatsBomb fixture in `../statsbomb/`, written by the real `project` and `export`
stages. It lets the frontend be developed and tested without the full data.

- **Regenerate** after any change to the contract or the exporter:
  `uv run python tests/bundle_fixture.py` (keeps this README).
- **Source:** gold tables built from `tests/fixtures/statsbomb/` (open-data commit
  `4b73468fc5b0f1950f9f66fada70ad3a4f9327cb`).
- **Synthetic parts:** the embedding views are seeded random unit vectors
  (geometry 32-d; finish and semantic full / masked / template 768-d, the browser model's width),
  so positions, neighbours, clusters and search rankings carry no meaning. Descriptions
  are one template sentence per goal tagged `fixture`; the assister is the passer of
  the last pass before the shot. `highlights.json` maps one goal (row 5) to the placeholder
  video id `fixture-video-id`, which does not exist on YouTube, clipped to
  `start_s` 30 and `end_s` 42.
- **Small-data overrides:** `clustering.min_cluster_size=2` and `clustering.min_samples=2`
  (7 goals cannot form clusters of 25) and `export.goal_shard_size=3` (several shards to exercise sharding).
- `tests/test_bundle_fixture.py` validates every file against the contract models and
  checks it still matches a fresh build structurally.

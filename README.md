# xGalaxy

A 3D star map of football goals built from StatsBomb Open Data. Each star is a goal: its position encodes how the goal was built, its brightness how unlikely it was (1 − xG), and constellations are clusters of goals built the same way.

The site is fully static: an offline Python pipeline turns raw event data into Parquet tables, embeddings and a web bundle that a React + three.js front end reads directly.

## Pipeline

```
uv sync
uv run xgalaxy ingest        # pinned sparse clone of statsbomb/open-data → data/bronze
uv run xgalaxy build-gold    # silver events + gold tables + reports/data_summary.md
uv run pytest                # offline tests on tests/fixtures (see docs/testing.md)
```

Configuration lives in `configs/default.yaml`; every change to a default is logged in `docs/decisions.md`.

## Data

Data © StatsBomb, provided under the [StatsBomb Open Data licence](https://github.com/statsbomb/open-data). Raw data is never committed; it is downloaded into the gitignored `data/` folder.

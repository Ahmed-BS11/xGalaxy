# Contributing to xGalaxy

Thanks for taking a look. Bug reports, ideas and pull requests are all welcome. This page covers how to get set up, what a change needs before it can be merged, and how it reaches the live site.

## Reporting a bug or suggesting an idea

Open an [issue](https://github.com/Ahmed-BS11/xGalaxy/issues). For a bug, include:

- what you did and what you expected;
- your browser and device;
- the link to the goal, if a goal was open (every selection is a URL).

## Setting up

You need [uv](https://docs.astral.sh/uv/), Node 22 and pnpm 10.

```sh
git clone https://github.com/<you>/xGalaxy.git && cd xGalaxy
uv sync --locked                      # Python 3.12 and the pipeline's dependencies
cd web && pnpm install --frozen-lockfile
```

**Frontend work needs no data download.** The repo includes a small bundle built by the real exporter from a 3-match fixture:

```sh
cd web
XGALAXY_DATA_DIR=../tests/fixtures/bundle pnpm dev
```

To work against the full sky, download the published bundle into `web/public/data/` (see [Run it locally](README.md#run-it-locally)).

**Pipeline work** needs the StatsBomb clone (`uv run xgalaxy ingest`, several GB, kept under the gitignored `data/`). The semantic view and the constellation names call an LLM, so they also need a `GEMINI_API_KEY` in `.env`. Answers are cached on disk, and you can iterate on a slice with `uv run xgalaxy embed --limit 50`.

## Making a change

1. **Branch** from `main`: `feat/…`, `fix/…`, `docs/…` or `test/…`.
2. **Keep commits small:** one finished change per commit, with a [Conventional Commits](https://www.conventionalcommits.org/) message that describes the technical change, such as `fix(web): keep an unhurried click a click instead of a short hold-to-fly`.
3. **Run the checks** before you push (below).
4. **Open a pull request** against `main`. Say what changed and why, and list the checks you ran. For visible changes, add a screenshot.

CI must be green before a merge. Every merge to `main` deploys the site.

### Checks

```sh
# Python
uv run ruff check --fix . && uv run ruff format .
uv run pytest                                   # offline, < 30 s

# Web (from web/)
pnpm typecheck && pnpm test
pnpm build && pnpm budget dist                  # 3 MB initial-load budget
pnpm test:e2e                                   # Chromium, against the fixture bundle
node scripts/verify-bundle.mjs ../tests/fixtures/bundle
```

When you change embeddings or `semantic.browser_model_dtype`, also run `uv run pytest -m slow`. It checks that the browser model still matches the Python one (see [docs/testing.md](docs/testing.md)).

## Project conventions

These keep the project reproducible and reviewable. Reviews check them.

- **Settings live in config.**
  - Pipeline thresholds belong in `configs/default.yaml`, and frontend numbers in `web/src/settings.ts`. Don't hardcode them.
  - When you change a default, add a line to [docs/decisions.md](docs/decisions.md) with the old value, the new value and the reason.
- **Tests stay offline.**
  - Anything that needs the network, downloaded models or the full dataset is marked `slow` and left out of the default run.
  - New code comes with tests. The coverage floor in `pyproject.toml` only ever goes up.
- **The bundle contract is the interface.**
  - The site reads only the static bundle described in [docs/bundle_contract.md](docs/bundle_contract.md).
  - A breaking change updates `src/xgalaxy/export/contract.py`, bumps `CONTRACT_VERSION` and regenerates the fixture bundle (`uv run python tests/bundle_fixture.py`).
- **Python style:**
  - typed throughout, on Python 3.12, Polars and Pydantic v2;
  - immutable records (frozen models or dataclasses);
  - a docstring at the top of every module saying why it exists;
  - `logging` in library code (only the CLI prints);
  - comments that explain *why*, not *what*.
- **Geometry stays label-free.** The geometry view never receives technique, body part, play pattern or shot type. The evaluation depends on it.
- **No media in git.** Never commit video, frames or broadcast images. Real footage appears only as YouTube embeds listed in `curation/highlights.csv`. Raw data stays out of git too, and no committed file outside `tests/fixtures/` may exceed 1 MB.

## Adding or fixing a goal clip

Clips are curated in [`curation/highlights.csv`](curation/highlights.csv), one row per goal:

```csv
goal_id,youtube_id,start_s,end_s
0034dfb1-6265-41df-92a1-bb0ba058776a,g3YCqYOYhh8,141,155
```

- **`goal_id`** is the StatsBomb shot id. It appears in the site's URL as `?goal=…` when the goal is open.
- **`start_s` and `end_s`** trim the clip to the goal, in seconds. Leave `end_s` empty to play a default length.

A pull request that fixes a wrong clip or adds a missing one is a great first contribution. Clips reach the site with the next data release.

## How a change reaches the site

- **Code:** merging to `main` runs CI, then the deploy workflow publishes the site to GitHub Pages.
- **Data:** the bundle is built locally by the pipeline and published as a GitHub release. Then `web/data-release.json` pins it, and the deploy verifies every file's checksum before publishing. The steps are in [docs/deploy.md](docs/deploy.md).

By contributing, you agree that your contributions are licensed under the [MIT licence](LICENSE).

# xGalaxy

3D star map of football goals, served as a fully static site on GitHub Pages.

## Commands
- uv run ruff check .            # lint (incl. type-annotation rules)
- uv run pytest                  # tests (no network); add -m slow for the embedding parity test
- uv run xgalaxy ingest          # sparse clone StatsBomb open-data → bronze
- uv run xgalaxy build-gold      # silver + gold tables, data_summary.md
- uv run xgalaxy embed           # geometry + semantic views (--limit N, --dry-run for LLM)
- uv run xgalaxy project         # fuse, neighbours, UMAP, HDBSCAN, constellation names
- uv run xgalaxy export          # web bundle → web/public/data/
- uv run xgalaxy eval            # eval/report.md
- uv run xgalaxy all             # every stage in order
- cd web && pnpm dev | pnpm build | pnpm test:e2e

## Engineering practices
- **Commits:** Conventional Commits with the milestone as scope: `feat(m1): …`, `fix(m1): …`, `test: …`, `ci: …`, `docs: …`, `chore: …`, `refactor: …`, `perf: …`. One finished sub-task per commit. Messages describe the technical change only.
- **Modules:** every module starts with a docstring saying what it does and why it exists. Add `from __future__ import annotations` at the top of every module.
- **Logging:** use `logger = logging.getLogger(__name__)` in library code; `print` is never used outside the CLI. The CLI (`typer.echo`/`secho`) is the only place that talks to the user.
- **Records and config:** immutable by default: frozen Pydantic models (`ConfigDict(frozen=True)`) or `@dataclass(frozen=True)`; `TypedDict` only for raw JSON shapes.
- **Comments:** explain *why*, not *what*: the non-obvious constraint, the upstream quirk, the reason a value was chosen (link `docs/decisions.md` where relevant). The same applies to workflow YAML and pyproject: each non-obvious setting gets a one-line comment.
- **Tests:**
  - Offline by default. Anything needing network, downloaded models or the full dataset is marked (`slow`) and deselected in `addopts`.
  - Every marker is declared in pyproject with how to select it, and documented in a short table in `docs/testing.md` alongside the test tiers: unit (CI, < 30 s) → slow/local → full-data runs.
  - Coverage: `pytest-cov` with `--cov-report=term-missing` and a `fail_under` floor that only ever goes up.
  - Fixtures are small and documented (README per fixture folder: what, why, source commit).
- **Pre-commit gates:** before committing, run `uv run ruff check --fix . && uv run ruff format .`, keep YAML/JSON valid, no trailing whitespace or missing EOF newline (fixtures excepted), and no committed file > 1 MB outside `tests/fixtures/` (data and media stay out of git).
- **CI hygiene:**
  - Every workflow sets `permissions: contents: read` (plus only what it needs, e.g. `pages: write`, `id-token: write` for deploy) and `timeout-minutes`.
  - Add `concurrency` so a new push cancels the outdated run.
  - Deploy is a separate workflow that runs only after tests pass (`workflow_call`/`needs`). Each workflow opens with a comment block explaining when and why it runs.
- **Dependencies:**
  - Install from the lock exactly as CI does (`uv sync --locked`).
  - Keep runtime deps minimal and add them in the milestone that needs them. Dev-only tools go in the `dev` group.
  - For security floors on transitive deps, use `[tool.uv] constraint-dependencies` with a comment saying why.

## Rules
- Python 3.12, uv, Polars, Pydantic v2. Type everything. No Makefile, no backend server.
- Defaults live in configs/default.yaml; never hardcode thresholds. Log any change to a default in docs/decisions.md with the reason.
- LLM calls only via xgalaxy.llm.client, offline only. Iterate with --limit 50; run full batches only when needed.
- Never feed technique, body_part, play_pattern or shot_type into the geometry view.
- Embeddings: jinaai/jina-embeddings-v2-base-en in Python and in the browser (transformers.js). The parity test must pass.
- The frontend must work from the static bundle alone; respect docs/bundle_contract.md and the 3 MB initial-load budget.
- No network in tests; use tests/fixtures.
- Never commit video, frames or broadcast images. Real footage appears only as YouTube embeds from curation/highlights.csv.

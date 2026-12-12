# Testing

Tests run in tiers, from cheapest to most expensive. Only the first runs in CI.

| Tier | Command | Needs | When |
|---|---|---|---|
| Unit + fixture pipeline | `uv run pytest` | Nothing: offline, uses `tests/fixtures/statsbomb/` (3 matches) | Every push (CI), before every commit |
| Slow | `uv run pytest -m slow` | Models in the local Hugging Face cache (never downloaded by the test) | Locally, when touching embeddings or `semantic.browser_model_dtype` |
| Full data | `uv run xgalaxy all` | The StatsBomb open-data clone (several GB, gitignored under `data/`) | Locally, when a milestone needs it |

Coverage is reported on every run (`--cov-report=term-missing`); `fail_under` in `pyproject.toml` only ever goes up.

## Slow tier

`tests/test_semantic_parity.py` embeds 10 sample texts with the Python model
(`jinaai/jina-embeddings-v2-base-en`, sentence-transformers) and with the ONNX build the
browser runs (`Xenova/jina-embeddings-v2-base-en`, weights chosen by
`semantic.browser_model_dtype`), and requires cosine >= `semantic.parity_min_cosine` for
each. It skips when a model is not cached. Fetch them once (set `HF_HUB_DISABLE_XET=1`
if downloads stall), then run:

```sh
uv run python -c "from sentence_transformers import SentenceTransformer as S; S('jinaai/jina-embeddings-v2-base-en', trust_remote_code=True)"
uv run python -c "from huggingface_hub import hf_hub_download as d; [d('Xenova/jina-embeddings-v2-base-en', f) for f in ('tokenizer.json', 'onnx/model_q4f16.onnx')]"
uv run pytest -m slow -s   # prints the min cosine
```

## Eval

`uv run xgalaxy eval` writes `eval/report.md` and `eval/metrics.json` from gold. It never
downloads a model: on the full data it embeds the search queries with the jina model from
the local Hugging Face cache (run with `HF_HUB_OFFLINE=1`).

- CI runs the whole eval stage on the 7-goal fixture through pytest
  (`tests/test_eval_stage.py`): gold, synthetic views and `project` from
  `tests/bundle_fixture.py`, and a hash-seeded fake encoder in place of
  `xgalaxy.embed.semantic.make_encoder`. With 7 goals each has only 6 neighbours, so the
  test sets `eval.k=5`. The test runs the stage twice and requires byte-identical outputs.
- The finish view (`tests/test_finish.py`) pins its sentences on fixture cards edited into
  known shapes (an overhead kick from a cross, set pieces, headers, runs, angles) and checks
  that no text names a player, team, competition or season; its embedding run uses the
  same fake encoder, so it needs no model.
- Full-data rerun check: `uv run xgalaxy eval --check` compares every number with the
  previous `eval/metrics.json` and fails (exit 1, files left unchanged) if any moved by
  more than `eval.rerun_tolerance`.

## Markers

| Marker | Means | Select with |
|---|---|---|
| `slow` | Needs downloaded models or large data; deselected by default | `uv run pytest -m slow` |

## Fixtures

- `tests/fixtures/statsbomb/`: raw open-data JSON for 3 matches, mirroring `open-data/data/`. See its README for why each match was chosen (shootout, own goal, in-game penalty, 360 / no 360).
- `tests/fixtures/llm/`: recorded model answers for the 7 fixture goals, in the response-cache layout. See its README for how to re-record them.
- LLM calls are never made in tests: `tests/conftest.py` hides any API key, and the client tests use fake backends.
- `tests/fixtures/bundle/`: a complete web bundle for the 7 fixture goals, written by the real `project` and `export` stages from synthetic embeddings (`tests/bundle_fixture.py`; regenerate with `uv run python tests/bundle_fixture.py`). The frontend develops against it; `tests/test_bundle_fixture.py` checks it against the contract models and a fresh build.
- The first UMAP fit in a test run pays a one-time numba compilation (about 10 s); later fits in the same run take milliseconds.

## Web tiers

The site in `web/` has its own tiers. Both run in CI (`web` job in `ci.yml`) against the committed fixture bundle, with no network and no model download.

| Tier | Command (in `web/`) | Needs | When |
|---|---|---|---|
| Typecheck | `pnpm typecheck` | Nothing | Every push (CI), before every commit |
| Unit (vitest) | `pnpm test` | `tests/fixtures/bundle/` read from disk | Every push (CI), before every commit: bundle loader and shard cache, replay timeline math, filters, query parsing and int8 ranking, camera framing, flight math (frame-rate independence, glide, look, drag grabbing the sky, wheel notches, cruise steps, fly-to timing), star approach that never backs away, world scaling, the constellations' rigid pull toward the centre (shapes kept, field stars moved continuously) and dust wrapping, star sprite size (points far away, a swollen disc up close), star picking on screen (a far star under the pointer beats a neighbour beside or behind the camera, an approached star is picked across its disc), marquee stars (larger and brighter for the biggest competitions, stacked on the final size), deep links, YouTube URL builders, the clip loop, the clip players' slots and the warm panel player's target |
| Initial-load budget | `pnpm build && pnpm budget dist <bundle dir>` | A built site; a bundle (fixture in CI, the full export locally) | Every push (CI) on the fixture; locally on the full bundle before shipping |
| Bundle integrity | `node scripts/verify-bundle.mjs <bundle dir> [version]` | A bundle with its `manifest.json` | Every push (CI) on the fixture bundle; every deploy on the release bundle (see `docs/deploy.md`) |
| End-to-end (Playwright) | `pnpm test:e2e` | Chromium (`pnpm exec playwright install chromium`) | Every push (CI), before every commit touching `web/` |

- **E2E setup.** `playwright.config.ts` builds the site and serves it with `vite preview`; `XGALAXY_DATA_DIR=../tests/fixtures/bundle` makes the preview server answer `<base>data/` from the fixture instead of `public/data/`. Requests to any host other than localhost are aborted.
- **Stubbed search model.** The embedder sits behind `src/search/embedder.ts`; e2e assigns `window.__XGALAXY_EMBEDDER__` before the page loads, so search runs end to end (chips, keywords, int8 cosine ranking, xG order) without transformers.js; the idle-time prefetch then resolves to the stub, so no model is downloaded.
- **Reaching stars.** WebGL cannot be targeted by selectors, so `window.__xgalaxy.starScreen(row)` returns a star's screen position and the test moves the real mouse there; hover and click still go through the real raycast. Headless Chromium renders WebGL with SwiftShader (`--enable-unsafe-swiftshader`).
- **Flight.** `window.__xgalaxy.pose()` returns the camera position and forward vector; flight tests hold real keys and the mouse button, spin the wheel, drag the sky, and assert on direction, the star under a drag following the cursor, inertia, the speed readout, fly-to arrival, that re-selecting a star moves in rather than back, and that right next to a star a click still opens the far goal under the pointer and flies up to it. Software WebGL renders few frames per second under parallel load, so these tests poll for an outcome instead of sleeping a fixed time. The fixtures mark the controls overlay as seen (`firstVisit: false`); one test opts in with `test.use({ firstVisit: true })`.
- **Highlight clips.** The fixture's one highlight (row 5, placeholder id `fixture-video-id`, 30 s to 42 s) drives the clip tests: the star is marked (`window.__xgalaxy.clipStars()`), resting on it embeds one muted looping iframe no sooner than the hover delay, a star without a clip keeps the replay, and the panel links to youtube.com. Players are laid over their card from outside it, so tests find them page-wide (`clip-preview`, `clip-player`, `[data-slot]`) and check they cover the card's `clip-frame` box. Requests to YouTube are aborted, so the warm players (`[data-warm]`, `clip-warm-*` while parked) never start and every goal gets a player of its own; those tests check the iframe `src` and position only, never playback.
- **Stub player.** `e2e/stubPlayer.ts` answers player-page requests with a tiny page that speaks the embed's postMessage protocol and records the commands it gets, so one test drives the warm players offline: a click switches the warm panel player to the clip (`loadVideoById`, `unMute`) with no new iframe, a rest switches the bare warm preview and leaves the panel player paused on the same clip, and the click after it plays that clip without loading it again.
- **Full bundle, by hand.** Symlink or copy the exported bundle to `web/public/data` (gitignored) and run `pnpm dev`. Dev builds show an fps overlay (`?stats` shows it in production builds); `?stress=100000` adds 100k synthetic stars in dev builds.

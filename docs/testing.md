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

## Markers

| Marker | Means | Select with |
|---|---|---|
| `slow` | Needs downloaded models or large data; deselected by default | `uv run pytest -m slow` |

## Fixtures

- `tests/fixtures/statsbomb/`: raw open-data JSON for 3 matches, mirroring `open-data/data/`. See its README for why each match was chosen (shootout, own goal, women's in-game penalty, 360 / no 360).
- `tests/fixtures/llm/`: recorded model answers for the 7 fixture goals, in the response-cache layout. See its README for how to re-record them.
- LLM calls are never made in tests: `tests/conftest.py` hides any API key, and the client tests use fake backends.
- `tests/fixtures/bundle/`: a complete web bundle for the 7 fixture goals, written by the real `project` and `export` stages from synthetic embeddings (`tests/bundle_fixture.py`; regenerate with `uv run python tests/bundle_fixture.py`). The frontend develops against it; `tests/test_bundle_fixture.py` checks it against the contract models and a fresh build.
- The first UMAP fit in a test run pays a one-time numba compilation (about 10 s); later fits in the same run take milliseconds.
- LLM calls are never made in tests; later milestones add recorded responses under `tests/fixtures/`.

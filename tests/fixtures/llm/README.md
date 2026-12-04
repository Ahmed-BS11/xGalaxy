# Recorded LLM answers

What: the response cache for the 7 goals of `tests/fixtures/statsbomb/` (full and masked
variants), laid out exactly like `semantic.cache_dir`:
`{model}/{prompt_version}/{variant}/{goal_id}.json`, plus `requests.jsonl`, the cost
ledger of the requests that produced them (real token counts).

Why: tests install this tree as the cache, so the description and semantic-view code
runs on real model answers with no network and no key. The answers also document what
the prompt produces.

Source: recorded from `gemini-3.5-flash-lite` (API version `3.5-flash-lite-07-2026`),
prompt version `v1`, on 2026-12-04, from the fixture at open-data commit
`4b73468fc5b0f1950f9f66fada70ad3a4f9327cb`. Cost: 2 requests, about $0.005.

Re-record (needs `GEMINI_API_KEY` in the environment or `.env`) after changing the
prompt, the card text, the tag vocabulary or the model:

```sh
uv run python -m xgalaxy.describe.record
```

It builds gold from the fixture in a temporary folder, asks the configured model, refuses
to write anything if any answer fell back to the template, and replaces the folder of the
configured model here. Remove folders of models or prompt versions that are no longer
configured: the tests expect exactly one model folder.

"""LLM client: cache, request packing, retries, throttle, validation, Gemini backend (offline)."""

from __future__ import annotations

import json
import os
import types
from pathlib import Path

import pytest
from pydantic import BaseModel

from conftest import REAL_DOTENV_CANDIDATES, EchoBackend, cards_in
from xgalaxy.config import load_config
from xgalaxy.llm import client as llm_client
from xgalaxy.llm.client import (
    GeminiBackend,
    LLMClient,
    LLMError,
    MissingApiKeyError,
    RawResponse,
    RetryableError,
    gemini_backend,
    load_api_key,
)


class Item(BaseModel):
    goal_id: str
    description: str
    tags: list[str]


def validate(item: dict) -> Item:
    parsed = Item.model_validate(item)
    if parsed.description == "bad":
        raise ValueError("bad description")
    return parsed


def render(texts):
    return "Goal cards ({}):\n[\n{}\n]".format(len(texts), ",\n".join(texts))


def items_for(ids):
    return {g: json.dumps({"goal_id": g, "scorer": g.upper()}) for g in ids}


def sem(tmp_path: Path, **overrides):
    base = {
        "semantic.cards_per_request": "2",
        "semantic.requests_per_minute": "0",
        "semantic.max_retries": "2",
    }
    cfg = load_config(overrides={**base, **{f"semantic.{k}": str(v) for k, v in overrides.items()}})
    return cfg.semantic


class Scripted:
    """Backend returning queued results (RawResponse, or an exception to raise)."""

    def __init__(self, *results):
        self.results = list(results)
        self.calls: list[str] = []

    def generate(self, model, system, user, schema, max_output_tokens):
        self.calls.append(user)
        result = self.results.pop(0)
        if isinstance(result, Exception):
            raise result
        return result

    def count_tokens(self, model, system, user):
        return 1


def ok(ids, description="fine"):
    items = [{"goal_id": g, "description": description, "tags": []} for g in ids]
    return RawResponse(json.dumps({"items": items}), 10, 5)


def make(tmp_path, backend, **overrides):
    sleeps: list[float] = []
    client = LLMClient(sem(tmp_path, **overrides), tmp_path / "cache", backend, sleep=sleeps.append)
    return client, sleeps


def run(client, ids):
    return client.generate_items("full", "sys", items_for(ids), render, {}, validate)


def test_cache_miss_then_hit(tmp_path):
    backend = EchoBackend()
    client, _ = make(tmp_path, backend)
    first = run(client, ["a", "b", "c"])
    assert set(first.outputs) == {"a", "b", "c"} and not first.failures
    assert len(backend.calls) == 2  # 2 cards per request
    assert client.usage().fresh_items == {"full": 3}
    assert client.cache_path("full", "a").is_file()

    again, _ = make(tmp_path, None)  # no backend: must be served from cache
    second = run(again, ["a", "b", "c"])
    assert second.outputs == first.outputs
    assert again.usage().cached_items == {"full": 3}
    assert len(again.ledger()) == 2


def test_cache_key_includes_model_and_prompt_version(tmp_path):
    client, _ = make(tmp_path, EchoBackend())
    run(client, ["a"])
    other, _ = make(tmp_path, None, prompt_version="v2")
    assert run(other, ["a"]).failures == {"a": "llm error: no API key (GEMINI_API_KEY)"}
    path = client.cache_path("full", "a")
    assert path.parts[-4:-2] == (client.model, client.prompt_version)


def test_invalid_cache_entry_is_ignored(tmp_path):
    client, _ = make(tmp_path, EchoBackend())
    path = client.cache_path("full", "a")
    path.parent.mkdir(parents=True)
    path.write_text("{not json")
    assert set(run(client, ["a"]).outputs) == {"a"}


def test_retryable_error_backs_off_and_honours_retry_after(tmp_path):
    backend = Scripted(RetryableError("429", retry_after=7.0), RetryableError("503"), ok(["a"]))
    client, sleeps = make(tmp_path, backend)
    assert set(run(client, ["a"]).outputs) == {"a"}
    assert sleeps == [7.0, 4.0]  # max(2*2^0, 7) then 2*2^1


def test_backoff_is_capped(tmp_path):
    backend = Scripted(RetryableError("503"), RetryableError("503"), ok(["a"]))
    client, sleeps = make(tmp_path, backend, retry_base_delay_s=50, retry_max_delay_s=60)
    run(client, ["a"])
    assert sleeps == [50.0, 60.0]


def test_retries_exhausted_falls_back_for_remaining_goals(tmp_path):
    backend = Scripted(*[RetryableError("503")] * 3)
    client, _ = make(tmp_path, backend)
    result = run(client, ["a", "b", "c"])
    assert not result.outputs
    assert set(result.failures) == {"a", "b", "c"}
    assert all(
        r.startswith("llm error: gave up after 3 attempts") for r in result.failures.values()
    )
    assert client.usage().failed_items == {"full": 3}
    assert client.ledger() == []


def test_fatal_error_is_not_retried(tmp_path):
    backend = Scripted(LLMError("400 bad request"))
    client, sleeps = make(tmp_path, backend)
    assert run(client, ["a"]).failures["a"] == "llm error: 400 bad request"
    assert sleeps == []


def test_invalid_json_then_valid(tmp_path):
    backend = Scripted(RawResponse("not json", 10, 5), ok(["a"]))
    client, _ = make(tmp_path, backend)
    assert set(run(client, ["a"]).outputs) == {"a"}
    assert len(client.ledger()) == 2  # both requests are billed


def test_invalid_item_retried_then_fallback(tmp_path):
    mixed = RawResponse(
        json.dumps(
            {
                "items": [
                    {"goal_id": "a", "description": "fine", "tags": []},
                    {"goal_id": "b", "description": "bad", "tags": []},
                ]
            }
        ),
        10,
        5,
    )
    backend = Scripted(ok(["a", "b"], "bad"), mixed, ok(["b"], "bad"))
    client, _ = make(tmp_path, backend)
    result = run(client, ["a", "b"])
    assert set(result.outputs) == {"a"}
    assert result.failures == {"b": "invalid output: bad description"}
    # the last round only asks again for b
    assert [c["goal_id"] for c in cards_in(backend.calls[-1])] == ["b"]


def test_missing_and_unknown_items(tmp_path):
    stray = {"goal_id": "zzz", "description": "fine", "tags": []}
    first = RawResponse(json.dumps({"items": [stray, "junk"]}), 10, 5)
    backend = Scripted(first, RawResponse(json.dumps({"items": {}}), 1, 1), ok(["a"]))
    client, _ = make(tmp_path, backend)
    assert set(run(client, ["a"]).outputs) == {"a"}


def test_missing_item_reason(tmp_path):
    empty = RawResponse(json.dumps({"items": []}), 1, 1)
    client, _ = make(tmp_path, Scripted(empty, empty, empty))
    assert run(client, ["a"]).failures == {"a": "missing from the response"}


def test_throttle_spaces_requests(tmp_path):
    now = [0.0]
    sleeps: list[float] = []

    def sleep(seconds):
        sleeps.append(seconds)
        now[0] += seconds

    client = LLMClient(
        sem(tmp_path, requests_per_minute=30, cards_per_request=1),
        tmp_path / "cache",
        EchoBackend(),
        sleep=sleep,
        clock=lambda: now[0],
    )
    run(client, ["a", "b", "c"])
    assert sleeps == [2.0, 2.0]


def test_usage_and_ledger_costs(tmp_path):
    client, _ = make(tmp_path, EchoBackend(), input_price_per_mtok=1.0, output_price_per_mtok=10.0)
    run(client, ["a", "b", "c"])
    usage = client.usage()
    assert usage.requests == {"full": 2}
    assert usage.input_tokens == {"full": 200}
    assert usage.cost_usd["full"] == pytest.approx(2 * (100 * 1 + 10 * 10) / 1e6)


def test_count_tokens_needs_backend(tmp_path):
    client, _ = make(tmp_path, None)
    with pytest.raises(MissingApiKeyError):
        client.count_tokens("s", "u")
    assert make(tmp_path, EchoBackend())[0].count_tokens("ab", "cd") == 1


def test_load_api_key_from_worktree_main_checkout(tmp_path, monkeypatch):
    main = tmp_path / "main"
    (main / ".git" / "worktrees" / "wt").mkdir(parents=True)
    (main / ".env").write_text("GEMINI_API_KEY=from-main\n")
    worktree = tmp_path / "wt"
    worktree.mkdir()
    (worktree / ".git").write_text(f"gitdir: {main / '.git' / 'worktrees' / 'wt'}\n")
    # Restore the real .env lookup the session fixture hides; keep the env var unset.
    monkeypatch.setattr(llm_client, "_dotenv_candidates", REAL_DOTENV_CANDIDATES)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(llm_client, "REPO_ROOT", worktree)
    assert llm_client._dotenv_candidates() == [worktree / ".env", main / ".env"]
    try:
        assert load_api_key() == "from-main"
    finally:
        os.environ.pop("GEMINI_API_KEY", None)  # load_dotenv wrote it outside monkeypatch


def test_gemini_backend_requires_key():
    with pytest.raises(MissingApiKeyError, match="GEMINI_API_KEY"):
        gemini_backend()


def test_retry_delay_parsing():
    body = {"error": {"details": [{"@type": "x"}, {"retryDelay": "12.5s"}]}}
    assert llm_client._retry_delay_from(body) == 12.5
    assert llm_client._retry_delay_from({"error": {"details": [{"retryDelay": "xs"}]}}) is None
    assert llm_client._retry_delay_from(None) is None
    assert llm_client._retry_delay_from("text") is None


class _FakeModels:
    def __init__(self, outcome):
        self.outcome = outcome
        self.kwargs: dict = {}

    def generate_content(self, **kwargs):
        self.kwargs = kwargs
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return self.outcome

    def count_tokens(self, **kwargs):
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return types.SimpleNamespace(total_tokens=42)


def _gemini(monkeypatch, outcome) -> tuple[GeminiBackend, _FakeModels]:
    from google import genai

    models = _FakeModels(outcome)
    monkeypatch.setattr(genai, "Client", lambda **kw: types.SimpleNamespace(models=models))
    return GeminiBackend("test-key"), models


def test_gemini_backend_generate(monkeypatch):
    usage = types.SimpleNamespace(
        prompt_token_count=30, candidates_token_count=7, thoughts_token_count=3
    )
    response = types.SimpleNamespace(text='{"items": []}', usage_metadata=usage)
    backend, models = _gemini(monkeypatch, response)
    raw = backend.generate("m", "sys", "user", {"type": "object"}, 99)
    assert raw == RawResponse('{"items": []}', 30, 10)  # thinking counted as output
    config = models.kwargs["config"]
    assert config.response_mime_type == "application/json"
    assert config.response_json_schema == {"type": "object"}
    assert config.max_output_tokens == 99
    assert backend.count_tokens("m", "s", "u") == 42


def test_gemini_backend_without_usage(monkeypatch):
    backend, _ = _gemini(monkeypatch, types.SimpleNamespace(text=None, usage_metadata=None))
    assert backend.generate("m", "s", "u", {}, 1) == RawResponse("", 0, 0)


def test_gemini_backend_error_translation(monkeypatch):
    from google.genai import errors

    body = {"error": {"code": 429, "details": [{"retryDelay": "3s"}]}}
    backend, _ = _gemini(monkeypatch, errors.ClientError(429, body))
    with pytest.raises(RetryableError) as info:
        backend.generate("m", "s", "u", {}, 1)
    assert info.value.retry_after == 3.0

    backend, _ = _gemini(monkeypatch, errors.ClientError(400, {"error": {"code": 400}}))
    with pytest.raises(LLMError):
        backend.count_tokens("m", "s", "u")

    backend, _ = _gemini(monkeypatch, ConnectionError("reset"))
    with pytest.raises(RetryableError):
        backend.generate("m", "s", "u", {}, 1)

    backend, _ = _gemini(monkeypatch, KeyError("other"))
    with pytest.raises(KeyError):
        backend.generate("m", "s", "u", {}, 1)


def test_daily_budget_stops_requests_and_resets_next_day(tmp_path):
    day = ["2026-12-08"]
    cfg = sem(tmp_path, requests_per_day=1)
    backend = EchoBackend()

    def client_for_today():
        cache = tmp_path / "cache"
        return LLMClient(cfg, cache, backend, sleep=lambda s: None, today=lambda: day[0])

    result = run(client_for_today(), ["a", "b", "c", "d"])
    assert set(result.outputs) == {"a", "b"}
    assert set(result.failures) == {"c", "d"}
    assert result.failures["c"].startswith("llm error: daily request budget used (1/1")

    # A new client the same day shares the counter; the next day starts fresh.
    assert set(run(client_for_today(), ["c", "d"]).failures) == {"c", "d"}
    day[0] = "2026-12-09"
    resumed = LLMClient(
        cfg, tmp_path / "cache", backend, sleep=lambda s: None, today=lambda: day[0]
    )
    assert set(run(resumed, ["a", "b", "c", "d"]).outputs) == {"a", "b", "c", "d"}
    assert resumed.usage().cached_items == {"full": 2}


def test_daily_budget_zero_means_no_cap(tmp_path):
    client, _ = make(tmp_path, EchoBackend(), requests_per_day=0)
    assert set(run(client, ["a", "b", "c"]).outputs) == {"a", "b", "c"}
    assert not (client.root / "daily_requests.json").exists()

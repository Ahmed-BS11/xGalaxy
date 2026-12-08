"""The only door to the LLM: cache, throttle, retries, cost ledger and backend.

Every LLM call in the project goes through `LLMClient`, which
- answers from an on-disk cache keyed by goal_id + prompt_version + model (one
  JSON file per goal and variant under `semantic.cache_dir`), so reruns cost
  nothing and an interrupted run resumes where it stopped;
- packs several goal cards into one request (`semantic.cards_per_request`) and
  spaces requests (`semantic.requests_per_minute`) to fit free-tier rate limits;
- retries transport errors and rate limits with exponential backoff, honouring the
  server's retry delay on 429s;
- validates each returned item and re-asks only for the goals that were missing
  or invalid, up to `semantic.max_retries` rounds;
- appends one record per request (tokens in/out, USD) to a ledger next to the
  cache, from which `xgalaxy.llm.costs` renders `reports/llm_costs.md`.

The provider SDK sits behind the small `Backend` protocol, so tests swap in a fake
and never touch the network.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from dotenv import load_dotenv
from pydantic import BaseModel, ConfigDict, ValidationError

from xgalaxy.config import REPO_ROOT, SemanticConfig

logger = logging.getLogger(__name__)

API_KEY_ENV = "GEMINI_API_KEY"
LEDGER_FILE = "requests.jsonl"
# Attempted calls per UTC day, shared by every run: the free tier's daily quota
# counts each attempt (retries included), and a run may stop and resume later.
DAILY_FILE = "daily_requests.json"
# HTTP codes worth retrying: request timeout, rate limit, transient server errors.
RETRYABLE_STATUS = frozenset({408, 429, 500, 502, 503, 504})


def wait(seconds: float) -> None:
    """Default sleep for throttling and backoff (a module hook so tests can skip it)."""
    time.sleep(seconds)


class MissingApiKeyError(RuntimeError):
    """No API key in the environment or in a .env file."""


class LLMError(RuntimeError):
    """A request failed for good (bad request, auth, or retries exhausted)."""


class DailyQuotaReachedError(LLMError):
    """`semantic.requests_per_day` attempts were already made today (UTC)."""


class RetryableError(RuntimeError):
    """A transient failure; `retry_after` is the server-suggested wait, if any."""

    def __init__(self, message: str, retry_after: float | None = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


@dataclass(frozen=True)
class RawResponse:
    """What a backend returns for one request."""

    text: str
    input_tokens: int
    output_tokens: int


class Backend(Protocol):
    """A provider SDK behind two calls."""

    def generate(
        self, model: str, system: str, user: str, schema: dict[str, Any], max_output_tokens: int
    ) -> RawResponse: ...

    def count_tokens(self, model: str, system: str, user: str) -> int: ...


def _dotenv_candidates() -> list[Path]:
    """`.env` in this checkout, then in the main checkout when this is a linked worktree."""
    paths = [REPO_ROOT / ".env"]
    git = REPO_ROOT / ".git"
    # A linked worktree has a `.git` file: "gitdir: <main>/.git/worktrees/<name>".
    if git.is_file():
        match = re.match(r"gitdir:\s*(.+)", git.read_text(encoding="utf-8").strip())
        if match:
            paths.append(Path(match.group(1)).resolve().parents[2] / ".env")
    return paths


def load_api_key() -> str | None:
    """API key from the environment or a .env file (an existing env var wins)."""
    for path in _dotenv_candidates():
        if path.is_file():
            load_dotenv(path, override=False)
    return os.environ.get(API_KEY_ENV) or None


def _retry_delay_from(payload: Any) -> float | None:
    """`retryDelay` ("37s") from a Google RPC error body, if present."""
    details = (
        (payload or {}).get("error", {}).get("details", []) if isinstance(payload, dict) else []
    )
    for detail in details:
        delay = detail.get("retryDelay") if isinstance(detail, dict) else None
        if isinstance(delay, str) and delay.endswith("s"):
            try:
                return float(delay[:-1])
            except ValueError:
                return None
    return None


class GeminiBackend:
    """google-genai SDK backend with JSON-schema constrained output."""

    def __init__(self, api_key: str) -> None:
        from google import genai
        from google.genai import types

        self._types = types
        # One attempt per SDK call: retries and backoff are owned by LLMClient.
        self._client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1)),
        )

    def _translate(self, exc: Exception) -> Exception:
        import httpx2
        from google.genai import errors

        if isinstance(exc, errors.APIError):
            if exc.code in RETRYABLE_STATUS:
                return RetryableError(str(exc), _retry_delay_from(exc.details))
            return LLMError(str(exc))
        if isinstance(exc, httpx2.TransportError | ConnectionError | TimeoutError):
            return RetryableError(str(exc))
        return exc

    def generate(
        self, model: str, system: str, user: str, schema: dict[str, Any], max_output_tokens: int
    ) -> RawResponse:
        config = self._types.GenerateContentConfig(
            system_instruction=system,
            response_mime_type="application/json",
            response_json_schema=schema,
            max_output_tokens=max_output_tokens,
        )
        try:
            response = self._client.models.generate_content(
                model=model, contents=user, config=config
            )
        except Exception as exc:
            raise self._translate(exc) from exc
        usage = response.usage_metadata
        prompt = (usage.prompt_token_count or 0) if usage else 0
        # Thinking tokens are billed as output.
        output = (
            ((usage.candidates_token_count or 0) + (usage.thoughts_token_count or 0))
            if usage
            else 0
        )
        return RawResponse(text=response.text or "", input_tokens=prompt, output_tokens=output)

    def count_tokens(self, model: str, system: str, user: str) -> int:
        try:
            result = self._client.models.count_tokens(model=model, contents=f"{system}\n\n{user}")
        except Exception as exc:
            raise self._translate(exc) from exc
        return int(result.total_tokens or 0)


def gemini_backend() -> GeminiBackend:
    """Backend for the configured key; raises MissingApiKeyError without one."""
    key = load_api_key()
    if not key:
        raise MissingApiKeyError(
            f"{API_KEY_ENV} is not set (environment or .env); LLM descriptions are unavailable."
        )
    return GeminiBackend(key)


class CacheEntry(BaseModel):
    """One validated answer for one goal and variant."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    goal_id: str
    variant: str
    model: str
    prompt_version: str
    output: dict[str, Any]


class RequestRecord(BaseModel):
    """One request in the cost ledger."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    model: str
    prompt_version: str
    variant: str
    n_items: int
    input_tokens: int
    output_tokens: int
    cost_usd: float


class RunUsage(BaseModel):
    """Counts for one client session, per variant."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    requests: dict[str, int]
    input_tokens: dict[str, int]
    output_tokens: dict[str, int]
    cost_usd: dict[str, float]
    cached_items: dict[str, int]
    fresh_items: dict[str, int]
    failed_items: dict[str, int]


@dataclass(frozen=True)
class ItemsResult:
    """Validated outputs by goal id, and the reason for every goal without one."""

    outputs: dict[str, dict[str, Any]]
    failures: dict[str, str]


def cost_usd(sem: SemanticConfig, input_tokens: float, output_tokens: float) -> float:
    return (
        input_tokens * sem.input_price_per_mtok + output_tokens * sem.output_price_per_mtok
    ) / 1e6


Validator = Callable[[dict[str, Any]], BaseModel]


class LLMClient:
    """Cached, throttled, retrying access to one model for one prompt version."""

    def __init__(
        self,
        sem: SemanticConfig,
        cache_dir: Path,
        backend: Backend | None,
        sleep: Callable[[float], None] | None = None,
        clock: Callable[[], float] = time.monotonic,
        today: Callable[[], str] | None = None,
        model: str | None = None,
        prompt_version: str | None = None,
    ) -> None:
        self.sem = sem
        # Descriptions use the semantic defaults; other tasks (constellation names)
        # pass their own model and prompt version, which also keeps their cache apart.
        self.model = model or sem.description_model
        self.prompt_version = prompt_version or sem.prompt_version
        self.root = cache_dir / self.model / self.prompt_version
        self.backend = backend
        self._sleep = sleep or wait
        self._clock = clock
        self._last_request: float | None = None
        self._today = today or (lambda: time.strftime("%Y-%m-%d", time.gmtime()))
        self._records: list[RequestRecord] = []
        self._cached: Counter[str] = Counter()
        self._fresh: Counter[str] = Counter()
        self._failed: Counter[str] = Counter()

    # ------------------------------------------------------------ cache

    def cache_path(self, variant: str, goal_id: str) -> Path:
        return self.root / variant / f"{goal_id}.json"

    def cached(self, variant: str, goal_id: str, validate: Validator) -> dict[str, Any] | None:
        """The cached output if present and still valid, else None."""
        path = self.cache_path(variant, goal_id)
        if not path.is_file():
            return None
        try:
            entry = CacheEntry.model_validate_json(path.read_text(encoding="utf-8"))
            return validate(entry.output).model_dump()
        except (ValidationError, ValueError) as exc:
            logger.warning("ignoring invalid cache entry %s: %s", path, exc)
            return None

    def _store(self, variant: str, goal_id: str, output: dict[str, Any]) -> None:
        path = self.cache_path(variant, goal_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        entry = CacheEntry(
            goal_id=goal_id,
            variant=variant,
            model=self.model,
            prompt_version=self.prompt_version,
            output=output,
        )
        path.write_text(entry.model_dump_json(indent=2) + "\n", encoding="utf-8")

    # ------------------------------------------------------------ requests

    def _throttle(self) -> None:
        interval = 60.0 / self.sem.requests_per_minute if self.sem.requests_per_minute > 0 else 0
        if self._last_request is not None:
            wait = self._last_request + interval - self._clock()
            if wait > 0:
                self._sleep(wait)
        self._last_request = self._clock()

    def _spend_daily_request(self) -> None:
        """Count one attempt against today's quota, or raise once it is used up."""
        limit = self.sem.requests_per_day
        if limit <= 0:
            return
        path = self.root / DAILY_FILE
        today = self._today()
        state = {"date": today, "count": 0}
        if path.is_file():
            stored = json.loads(path.read_text(encoding="utf-8"))
            if stored.get("date") == today:
                state = stored
        if state["count"] >= limit:
            raise DailyQuotaReachedError(
                f"daily request budget used ({state['count']}/{limit} on {today} UTC); "
                "rerun tomorrow to continue from the cache"
            )
        state["count"] += 1
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(state) + "\n", encoding="utf-8")

    def _call(self, system: str, user: str, schema: dict[str, Any], n_items: int) -> RawResponse:
        if self.backend is None:
            raise MissingApiKeyError(f"no API key ({API_KEY_ENV})")
        max_tokens = self.sem.max_output_tokens_per_card * n_items
        for attempt in range(self.sem.max_retries + 1):
            self._spend_daily_request()
            self._throttle()
            try:
                return self.backend.generate(self.model, system, user, schema, max_tokens)
            except RetryableError as exc:
                if attempt == self.sem.max_retries:
                    raise LLMError(f"gave up after {attempt + 1} attempts: {exc}") from exc
                backoff = min(self.sem.retry_base_delay_s * 2**attempt, self.sem.retry_max_delay_s)
                delay = max(backoff, exc.retry_after or 0.0)
                logger.warning("retryable LLM error (%s); retrying in %.1fs", exc, delay)
                self._sleep(delay)
        raise AssertionError("unreachable")  # pragma: no cover

    def _record(self, variant: str, n_items: int, raw: RawResponse) -> None:
        record = RequestRecord(
            model=self.model,
            prompt_version=self.prompt_version,
            variant=variant,
            n_items=n_items,
            input_tokens=raw.input_tokens,
            output_tokens=raw.output_tokens,
            cost_usd=round(cost_usd(self.sem, raw.input_tokens, raw.output_tokens), 8),
        )
        self._records.append(record)
        self.root.mkdir(parents=True, exist_ok=True)
        with (self.root / LEDGER_FILE).open("a", encoding="utf-8") as fh:
            fh.write(record.model_dump_json() + "\n")

    def generate_items(
        self,
        variant: str,
        system: str,
        items: Mapping[str, str],
        render: Callable[[Sequence[str]], str],
        schema: dict[str, Any],
        validate: Validator,
        per_request: int | None = None,
        id_key: str = "goal_id",
    ) -> ItemsResult:
        """Validated outputs for `items` (item id -> text), from cache or the model.

        Each request carries up to `per_request` (default `cards_per_request`) items
        rendered by `render` and must answer `{"items": [{id_key: ...}, ...]}`. Items
        missing from the answer or failing `validate` are asked again, up to
        `max_retries` more rounds.
        A request that still fails after its transport retries ends the loop: the
        remaining goals are returned as failures (the caller falls back).
        """
        outputs: dict[str, dict[str, Any]] = {}
        failures: dict[str, str] = {}
        pending: list[str] = []
        for goal_id in items:
            hit = self.cached(variant, goal_id, validate)
            if hit is None:
                pending.append(goal_id)
            else:
                outputs[goal_id] = hit
                self._cached[variant] += 1
        size = max(1, per_request or self.sem.cards_per_request)
        for _round in range(self.sem.max_retries + 1):
            if not pending:
                break
            for start in range(0, len(pending), size):
                chunk = pending[start : start + size]
                try:
                    raw = self._call(system, render([items[g] for g in chunk]), schema, len(chunk))
                except (LLMError, MissingApiKeyError) as exc:
                    for goal_id in pending[start:]:
                        failures[goal_id] = f"llm error: {exc}"
                    self._failed[variant] += len(pending) - start
                    return ItemsResult(outputs, failures)
                self._record(variant, len(chunk), raw)
                self._accept(variant, chunk, raw.text, validate, outputs, failures, id_key)
            pending = [g for g in pending if g not in outputs]
        self._failed[variant] += len(pending)
        return ItemsResult(outputs, {g: failures[g] for g in pending})

    def _accept(
        self,
        variant: str,
        chunk: Sequence[str],
        text: str,
        validate: Validator,
        outputs: dict[str, dict[str, Any]],
        failures: dict[str, str],
        id_key: str = "goal_id",
    ) -> None:
        try:
            answer = json.loads(text)
            returned = answer["items"]
            if not isinstance(returned, list):
                raise TypeError("items is not a list")
        except (json.JSONDecodeError, KeyError, TypeError) as exc:
            for goal_id in chunk:
                failures[goal_id] = f"invalid JSON: {exc}"
            logger.warning("invalid JSON for %s goals (%s)", len(chunk), exc)
            return
        wanted = set(chunk)
        for item in returned:
            goal_id = item.get(id_key) if isinstance(item, dict) else None
            if goal_id not in wanted or goal_id in outputs:
                continue
            try:
                output = validate(item).model_dump()
            except (ValidationError, ValueError) as exc:
                failures[goal_id] = f"invalid output: {_short(exc)}"
                logger.info(
                    "goal %s (%s): invalid output, will retry: %s", goal_id, variant, _short(exc)
                )
                continue
            outputs[goal_id] = output
            self._fresh[variant] += 1
            self._store(variant, goal_id, output)
        for goal_id in chunk:
            if goal_id not in outputs and goal_id not in failures:
                failures[goal_id] = "missing from the response"

    # ------------------------------------------------------------ accounting

    def count_tokens(self, system: str, user: str) -> int:
        if self.backend is None:
            raise MissingApiKeyError(f"no API key ({API_KEY_ENV})")
        return self.backend.count_tokens(self.model, system, user)

    def usage(self) -> RunUsage:
        variants = sorted(
            {r.variant for r in self._records}
            | set(self._cached)
            | set(self._fresh)
            | set(self._failed)
        )
        return RunUsage(
            requests={v: sum(1 for r in self._records if r.variant == v) for v in variants},
            input_tokens={
                v: sum(r.input_tokens for r in self._records if r.variant == v) for v in variants
            },
            output_tokens={
                v: sum(r.output_tokens for r in self._records if r.variant == v) for v in variants
            },
            cost_usd={
                v: sum(r.cost_usd for r in self._records if r.variant == v) for v in variants
            },
            cached_items={v: self._cached[v] for v in variants},
            fresh_items={v: self._fresh[v] for v in variants},
            failed_items={v: self._failed[v] for v in variants},
        )

    def ledger(self) -> list[RequestRecord]:
        """Every request ever recorded for this model and prompt version."""
        path = self.root / LEDGER_FILE
        if not path.is_file():
            return []
        lines = path.read_text(encoding="utf-8").splitlines()
        return [RequestRecord.model_validate_json(line) for line in lines if line.strip()]


def _short(exc: Exception) -> str:
    if isinstance(exc, ValidationError):
        return "; ".join(str(e["msg"]) for e in exc.errors())
    return str(exc)

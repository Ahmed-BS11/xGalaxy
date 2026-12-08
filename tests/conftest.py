"""Shared test setup: no test may reach the LLM provider, and helpers for fake LLM answers."""

from __future__ import annotations

import json
from collections.abc import Iterator
from typing import Any

import pytest

from xgalaxy.llm import client as llm_client
from xgalaxy.llm.client import RawResponse

# The unpatched lookup, for the test that checks it.
REAL_DOTENV_CANDIDATES = llm_client._dotenv_candidates


@pytest.fixture(scope="session", autouse=True)
def _no_llm_key() -> Iterator[None]:
    """Hide any real API key (environment or .env) so tests stay offline and fast.

    Session scope: module-scoped fixtures (e.g. the bundle builds) run before any
    function-scoped fixture, and must not see a key either.
    """
    with pytest.MonkeyPatch.context() as mp:
        mp.setenv(llm_client.API_KEY_ENV, "")
        mp.setattr(llm_client, "_dotenv_candidates", lambda: [])
        # The request throttle and backoff must not slow the suite down.
        mp.setattr(llm_client, "wait", lambda seconds: None)
        yield


def cards_in(user: str) -> list[dict[str, Any]]:
    """Goal cards of a rendered user prompt ("Goal cards (n):\\n[...]")."""
    return json.loads(user.split("\n", 1)[1])


class EchoBackend:
    """Fake backend: answers every card with a valid, deterministic item."""

    def __init__(self, tags: tuple[str, ...] = ("opener",)) -> None:
        self.tags = list(tags)
        self.calls: list[str] = []

    def generate(self, model, system, user, schema, max_output_tokens):
        self.calls.append(user)
        items = [
            {"goal_id": c["goal_id"], "description": f"{c['scorer']} scores.", "tags": self.tags}
            for c in cards_in(user)
        ]
        return RawResponse(text=json.dumps({"items": items}), input_tokens=100, output_tokens=10)

    def count_tokens(self, model, system, user):
        return len(system + user) // 4

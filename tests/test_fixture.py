"""Sanity checks on the 3-match StatsBomb fixture used by every offline test."""

import json
from pathlib import Path

import pytest

FIXTURE = Path(__file__).parent / "fixtures" / "statsbomb"


def _match_ids() -> list[int]:
    return sorted(int(p.stem) for p in (FIXTURE / "events").glob("*.json"))


def test_fixture_has_three_matches():
    assert len(_match_ids()) == 3


def test_competitions_file_is_a_list():
    competitions = json.loads((FIXTURE / "competitions.json").read_text())
    assert isinstance(competitions, list)
    assert competitions


def test_every_match_is_listed_with_lineups():
    listed = {
        m["match_id"]
        for f in (FIXTURE / "matches").glob("*/*.json")
        for m in json.loads(f.read_text())
    }
    for match_id in _match_ids():
        assert match_id in listed
        assert (FIXTURE / "lineups" / f"{match_id}.json").exists()


@pytest.mark.parametrize("match_id", _match_ids())
def test_events_contain_goals(match_id):
    events = json.loads((FIXTURE / "events" / f"{match_id}.json").read_text())
    goals = [
        e for e in events if e["type"]["name"] == "Shot" and e["shot"]["outcome"]["name"] == "Goal"
    ]
    assert goals


def test_fixture_covers_extraction_edge_cases():
    shootout = own_goal = penalty = False
    for match_id in _match_ids():
        events = json.loads((FIXTURE / "events" / f"{match_id}.json").read_text())
        for e in events:
            name = e["type"]["name"]
            if name == "Shot" and e["period"] == 5:
                shootout = True
            if name == "Shot" and e["period"] < 5 and e["shot"]["type"]["name"] == "Penalty":
                penalty = True
            if name.startswith("Own Goal"):
                own_goal = True
    assert shootout, "fixture needs a penalty shootout"
    assert own_goal, "fixture needs an own goal"
    assert penalty, "fixture needs an in-game penalty"


def test_at_least_one_match_has_360():
    assert list((FIXTURE / "three-sixty").glob("*.json"))

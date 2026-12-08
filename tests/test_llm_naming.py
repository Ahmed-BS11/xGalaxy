import json

import polars as pl
import pytest

from bundle_fixture import prepare_fixture_data
from test_naming import _card
from xgalaxy.config import load_config
from xgalaxy.llm.client import LLMClient, RawResponse
from xgalaxy.project import llm_naming, naming
from xgalaxy.project.run import build_project, output_paths


@pytest.fixture
def cfg(tmp_path):
    return load_config(overrides={"paths.data_dir": str(tmp_path)})


def _clusters(user):
    return json.loads(user.split("\n", 1)[1])


class NameBackend:
    """Names each cluster after its size; `bad` ids get an over-long name."""

    def __init__(self, bad=()):
        self.bad = set(bad)
        self.calls: list[str] = []

    def generate(self, model, system, user, schema, max_output_tokens):
        self.calls.append(user)
        items = []
        for c in _clusters(user):
            cid = c["cluster_id"]
            name = "Far Too Many Words" if cid in self.bad else f"Size {c['size']}"
            items.append({"cluster_id": cid, "name": name, "blurb": "Shared trait."})
        return RawResponse(json.dumps({"items": items}), 100, 20)

    def count_tokens(self, model, system, user):
        return 1


def _namer(cfg, tmp_path, backend):
    client = LLMClient(cfg.semantic, tmp_path / "llm", backend, model="m", prompt_version="n-test")
    return llm_naming.LLMNamer(cfg, client)


def _samples(n=3):
    return [
        naming.ClusterSample(
            cluster=i, size=10 + i, cards=[_card(f"g{i}a"), _card(f"g{i}b", body_part="Head")]
        )
        for i in range(n)
    ]


def test_llm_namer_names_all_clusters_in_one_request(cfg, tmp_path):
    backend = NameBackend()
    namer = _namer(cfg, tmp_path, backend)
    names = namer.name(_samples())
    assert [n.name for n in names] == ["Size 10", "Size 11", "Size 12"]
    assert len(backend.calls) == 1
    sent = _clusters(backend.calls[0])
    assert [len(c["goals"]) for c in sent] == [2, 2, 2]
    # Full cards: the namer may use technique and body part.
    assert sent[0]["goals"][1]["body_part"] == "Head"
    assert namer.key == "llm-m-n-test"


def test_llm_namer_reuses_cached_names_per_sample(cfg, tmp_path):
    backend = NameBackend()
    _namer(cfg, tmp_path, backend).name(_samples())
    again = NameBackend()
    names = _namer(cfg, tmp_path, again).name(_samples(4))
    assert [n.name for n in names][-1] == "Size 13"
    # Only the new cluster is sent.
    assert len(_clusters(again.calls[0])) == 1


def test_sample_id_changes_with_the_sample():
    a = naming.ClusterSample(cluster=0, size=5, cards=[_card("x")])
    assert llm_naming.sample_id(a) == llm_naming.sample_id(a.model_copy(update={"cluster": 9}))
    assert llm_naming.sample_id(a) != llm_naming.sample_id(a.model_copy(update={"size": 6}))
    other = a.model_copy(update={"cards": [_card("y")]})
    assert llm_naming.sample_id(a) != llm_naming.sample_id(other)


def test_llm_namer_raises_when_a_cluster_stays_unnamed(cfg, tmp_path):
    samples = _samples()
    bad = llm_naming.sample_id(samples[1])
    namer = _namer(cfg, tmp_path, NameBackend(bad=[bad]))
    with pytest.raises(llm_naming.NamingIncompleteError, match="1 of 3 clusters unnamed"):
        namer.name(samples)


def test_make_namer_needs_llm_provider_and_key(cfg, monkeypatch):
    template = load_config(overrides={"clustering.naming_provider": "template"})
    assert llm_naming.make_namer(template) is None
    assert llm_naming.make_namer(cfg) is None  # tests never see a key
    monkeypatch.setattr(llm_naming, "gemini_backend", NameBackend)
    namer = llm_naming.make_namer(cfg)
    assert namer is not None
    assert namer.key == f"llm-{cfg.semantic.naming_model}-{cfg.clustering.naming_prompt_version}"


class FailingNamer:
    key = "llm-failing"

    def name(self, samples):
        raise llm_naming.NamingIncompleteError("no names")


def test_project_falls_back_to_template_names_and_retries_next_run(tmp_path, caplog):
    cfg = prepare_fixture_data(tmp_path)
    build_project(cfg, namer=FailingNamer())
    rows = pl.read_parquet(output_paths(cfg)["constellations"])
    assert rows.height > 0
    assert set(rows["namer"]) == {naming.TemplateNamer.key}
    assert "using the template namer" in caplog.text
    # The run is recorded under the template key, so the LLM namer is tried again.
    assert build_project(cfg, namer=FailingNamer()).cached is False
    assert build_project(cfg, namer=naming.TemplateNamer(cfg)).cached is True


class RepeatingBackend(NameBackend):
    """First round: every cluster is "Same Name"; rename round: distinct names."""

    def __init__(self, rename_to=None):
        super().__init__()
        self.rename_to = rename_to

    def generate(self, model, system, user, schema, max_output_tokens):
        self.calls.append(user)
        renaming = "already used" in system
        items = []
        for c in _clusters(user):
            name = (self.rename_to or f"Other {c['size']}") if renaming else "Same Name"
            items.append({"cluster_id": c["cluster_id"], "name": name, "blurb": "Shared."})
        return RawResponse(json.dumps({"items": items}), 100, 20)


def test_llm_namer_asks_again_for_repeated_names(cfg, tmp_path):
    backend = RepeatingBackend()
    names = _namer(cfg, tmp_path, backend).name(_samples())
    # The first (largest) cluster keeps its name; only the repeats are re-sent.
    assert [n.name for n in names] == ["Same Name", "Other 11", "Other 12"]
    assert [len(_clusters(u)) for u in backend.calls] == [3, 2]


def test_llm_namer_leaves_unfixable_repeats_to_unique_names(cfg, tmp_path):
    # The rename round keeps answering a taken name: those items fail validation.
    backend = RepeatingBackend(rename_to="same name")
    names = _namer(cfg, tmp_path, backend).name(_samples())
    assert [n.name for n in names] == ["Same Name"] * 3
    unique = naming.unique_names(names)
    assert len({n.name for n in unique}) == 3


class StubbornBackend(NameBackend):
    """Repeats a taken name until the prompt lists its rejected answers."""

    def generate(self, model, system, user, schema, max_output_tokens):
        self.calls.append(system)
        if "already used" not in system:
            name = "Same Name"
        elif "already rejected" in system:
            name = None
        else:
            name = "Same Name"
        items = [
            {"cluster_id": c["cluster_id"], "name": name or f"Fresh {c['size']}", "blurb": "B."}
            for c in _clusters(user)
        ]
        return RawResponse(json.dumps({"items": items}), 100, 20)


def test_llm_namer_second_round_lists_rejected_answers(cfg, tmp_path):
    backend = StubbornBackend()
    names = _namer(cfg, tmp_path, backend).name(_samples())
    assert [n.name for n in names] == ["Same Name", "Fresh 11", "Fresh 12"]
    assert '"Same Name"' in backend.calls[-1].split("already rejected")[1]


def test_name_key_ignores_case_and_plurals():
    assert llm_naming.name_key("Throw-In Build-Ups") == llm_naming.name_key("throw-in build-up")
    assert llm_naming.name_key("Corner Headers") != llm_naming.name_key("Corner Volleys")

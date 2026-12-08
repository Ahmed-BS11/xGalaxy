import pytest

from xgalaxy.config import load_config
from xgalaxy.project import naming
from xgalaxy.transform.schemas import CardChainStep, GoalCardContent


@pytest.fixture
def cfg(tmp_path):
    return load_config(overrides={"paths.data_dir": str(tmp_path)})


def _card(goal_id="g", **kw):
    base = dict(
        goal_id=goal_id,
        competition="La Liga",
        season="2015/2016",
        competition_stage="Regular Season",
        date="2016-01-01",
        team="A",
        opponent="B",
        player="P",
        minute=10,
        score_before=(0, 0),
        score_after=(1, 0),
        final_score=(1, 0),
        game_state="opener",
        is_winning_goal=True,
        xg=0.1,
        technique="Normal",
        body_part="Right Foot",
        shot_type="Open Play",
        play_pattern="Regular Play",
        set_piece_origin=None,
        is_penalty=False,
        chain=[
            CardChainStep(
                type="Shot",
                player="P",
                pass_type=None,
                pass_height=None,
                cross=False,
                through_ball=False,
                cut_back=False,
                start=(100.0, 40.0),
                end=(120.0, 40.0),
            )
        ],
        chain_duration_s=0.0,
        n_passes=3,
    )
    base.update(kw)
    return GoalCardContent(**base)


@pytest.mark.parametrize(
    ("kw", "expected"),
    [
        ({"is_penalty": True, "set_piece_origin": "Penalty"}, "Penalties Centre"),
        ({"set_piece_origin": "Corner", "body_part": "Head"}, "Corner Headers"),
        ({"set_piece_origin": "Direct Free Kick"}, "Free-Kick Right-Footers"),
        ({"play_pattern": "From Counter", "technique": "Lob"}, "Counter Chips"),
        ({"n_passes": 9, "body_part": "Left Foot"}, "Team-Move Left-Footers"),
        ({"n_passes": 0, "technique": "Volley"}, "Direct Volleys"),
        ({"technique": "Backheel"}, "Open-Play Backheels"),
        ({"technique": "Overhead Kick"}, "Open-Play Bicycles"),
        ({"body_part": "Other"}, "Open-Play Finishes"),
    ],
)
def test_template_namer_traits(cfg, kw, expected):
    sample = naming.ClusterSample(cluster=0, size=30, cards=[_card(**kw)] * 3)
    (item,) = naming.TemplateNamer(cfg).name([sample])
    assert item.name == expected
    assert len(item.blurb.split()) <= naming.MAX_BLURB_WORDS
    assert item.blurb.startswith("30 goals")


def _shot(start, end=(120.0, 40.0)):
    return [
        CardChainStep(
            type="Shot",
            player="P",
            pass_type=None,
            pass_height=None,
            cross=False,
            through_ball=False,
            cut_back=False,
            start=start,
            end=end,
        )
    ]


@pytest.mark.parametrize(
    ("kw", "expected"),
    [
        ({"chain": _shot((116.0, 40.0))}, "Close-Range Open-Play Right-Footers"),
        ({"chain": _shot((90.0, 40.0))}, "Long-Range Open-Play Right-Footers"),
        ({"chain": _shot((105.0, 25.0))}, "Left-Side Open-Play Right-Footers"),
        ({"chain": _shot((105.0, 55.0))}, "Right-Side Open-Play Right-Footers"),
        ({"chain": _shot((108.0, 40.0), (120.0, 37.0)), "is_penalty": True}, "Penalties Left"),
        ({"chain": _shot((108.0, 40.0), (120.0, 43.0)), "is_penalty": True}, "Penalties Right"),
    ],
)
def test_template_namer_zones(cfg, kw, expected):
    sample = naming.ClusterSample(cluster=0, size=30, cards=[_card(**kw)] * 3)
    assert naming.TemplateNamer(cfg).name([sample])[0].name == expected


def test_template_namer_needs_cards(cfg):
    with pytest.raises(ValueError, match="no sample cards"):
        naming.TemplateNamer(cfg).name([naming.ClusterSample(cluster=0, size=1, cards=[])])


def test_constellation_name_limits():
    with pytest.raises(ValueError, match="3 words"):
        naming.ConstellationName(name="one two three four", blurb="ok")
    with pytest.raises(ValueError, match="20 words"):
        naming.ConstellationName(name="ok", blurb=" ".join(["w"] * 21))


def test_unique_names_suffixes():
    given = ["A B", "A B", "C", "A B", "X Y Z", "X Y Z", "Q Y Z", "Q Y Z"]
    names = [naming.ConstellationName(name=n, blurb="b") for n in given]
    assert [n.name for n in naming.unique_names(names)] == [
        "A B",
        "A B Alpha",
        "C",
        "A B Beta",
        "X Y Z",
        "Y Z Alpha",
        "Q Y Z",
        "Y Z Beta",
    ]
    many = [naming.ConstellationName(name="P", blurb="b")] * 12
    assert naming.unique_names(many)[-1].name == "P 12"


class _CountingNamer:
    key = "counting-v1"

    def __init__(self):
        self.calls = 0

    def name(self, samples):
        self.calls += 1
        return [naming.ConstellationName(name="Same", blurb=f"c{s.cluster}") for s in samples]


def test_name_clusters_caches_by_member_hash(tmp_path):
    namer = _CountingNamer()
    samples = [naming.ClusterSample(cluster=i, size=1, cards=[_card()]) for i in range(2)]
    hashes = [naming.member_hash([f"m{i}"], ["s"]) for i in range(2)]
    first = naming.name_clusters(namer, samples, hashes, tmp_path)
    second = naming.name_clusters(namer, samples, hashes, tmp_path)
    assert namer.calls == 1
    assert first == second
    assert [n.name for n in first] == ["Same", "Same Alpha"]
    assert naming.member_hash(["b", "a"], ["s"]) == naming.member_hash(["a", "b"], ["s"])


def test_name_clusters_rejects_short_batches(tmp_path):
    class Broken:
        key = "broken"

        def name(self, samples):
            return []

    with pytest.raises(ValueError, match="returned 0 names"):
        naming.name_clusters(
            Broken(), [naming.ClusterSample(cluster=0, size=1, cards=[_card()])], ["h"], tmp_path
        )

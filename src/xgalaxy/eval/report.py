"""Render `eval/report.md` from the eval metrics.

Pure formatting: every number comes from `EvalMetrics`, and nothing depends on
the clock or the machine, so the same metrics always give the same bytes.
"""

from __future__ import annotations

from xgalaxy.config import Config
from xgalaxy.eval.labels import LABELS
from xgalaxy.eval.run import EvalMetrics

LEAKY_MARK = "†"


def _f(value: float) -> str:
    return f"{value:.3f}"


def _table(header: list[str], rows: list[list[str]]) -> list[str]:
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    lines += ["| " + " | ".join(row) + " |" for row in rows]
    return lines


def _definitions(cfg: Config) -> dict[str, str]:
    ev = cfg.eval
    return {
        "technique": "StatsBomb shot technique",
        "body_part": "StatsBomb shot body part",
        "play_pattern": "StatsBomb play pattern of the possession",
        "shot_type": "StatsBomb shot type",
        "long_range": f"shot taken more than {ev.long_range_m:g} m from the goal centre",
        "team_move": f"at least {ev.team_move_min_passes} passes in the build-up",
        "solo_run": (
            f"scorer's own carries and dribbles cover at least {ev.solo_run_min_m:g} m, "
            f"with at most {ev.solo_run_max_passes} pass in the build-up"
        ),
        "cutback": "a pass in the build-up is a cut-back",
        "header": "body part is Head",
    }


def _labels_section(cfg: Config, m: EvalMetrics) -> list[str]:
    defs = _definitions(cfg)
    rows = []
    for lab in m.labels:
        size = f"{lab.n_positive} goals" if lab.derived else f"{lab.n_values} values"
        rows.append([f"`{lab.name}`", defs[lab.name], size, _f(lab.prior)])
    return [
        "## Labels",
        "",
        "How each goal was scored, from gold. None of these fields is fed to the geometry view.",
        f"Distances use StatsBomb pitch units (yards) x {cfg.eval.metres_per_unit} m.",
        "",
        *_table(["Label", "Definition", "Size", "Random agreement"], rows),
        "",
    ]


def _ablation_section(m: EvalMetrics) -> list[str]:
    rows = []
    for row in m.ablation:
        name = f"{row.name} {LEAKY_MARK}" if row.leaky else row.name
        rows.append([name, *(_f(row.agreement[lab]) for lab in LABELS), f"**{_f(row.mean)}**"])
    lines = [
        f"## Ablation: agreement@{m.k}",
        "",
        f"Share of a goal's {m.k} nearest neighbours with the same label value, averaged per "
        "value and then over values (macro). `random` is the expected score of uniformly random "
        "neighbours, i.e. the label prior.",
        "",
        *_table(["View", *LABELS, "Mean"], rows),
        "",
    ]
    by_name = {r.name: r for r in m.ablation}
    masked, full = by_name.get("semantic-masked"), by_name.get("semantic-full")
    if masked and full:
        gap = ", ".join(
            f"{lab} {_f(full.agreement[lab])} vs {_f(masked.agreement[lab])}"
            for lab in ("technique", "body_part")
        )
        lines += [
            f"{LEAKY_MARK} Leaky: full descriptions name the technique and body part, so "
            f"semantic-full neighbours share them for free ({gap} for masked); the headline "
            "semantic row is semantic-masked, and fused uses masked.",
            "",
        ]
    random = by_name.get("random")
    if random:
        below = [
            f"{r.name} on {lab} ({_f(r.agreement[lab])} vs {_f(random.agreement[lab])})"
            for r in m.ablation
            if r.view is not None
            for lab in LABELS
            if r.agreement[lab] < random.agreement[lab]
        ]
        lines += [f"Below random: {'; '.join(below) if below else 'none'}.", ""]
    return lines


def _cluster_section(m: EvalMetrics) -> list[str]:
    c = m.clusters
    rows = [[f"`{lab}`", _f(c.nmi[lab]), _f(c.shuffled_nmi[lab])] for lab in LABELS]
    return [
        "## Cluster quality",
        "",
        f"{c.n_clusters} HDBSCAN clusters (fused view); noise share **{_f(c.noise_share)}**.",
        "NMI is computed over clustered goals only (noise belongs to no cluster); read it with "
        "the noise share. The shuffled column permutes cluster labels (seeded), which gives "
        "the score of chance.",
        "",
        *_table(["Label", "NMI", "NMI, shuffled clusters"], rows),
        "",
    ]


def _search_section(m: EvalMetrics) -> list[str]:
    s = m.search
    if s is None:
        return ["## Search", "", "Skipped: no search vectors in gold.", ""]
    rows = [
        [str(i), r.query, f"`{r.filters}`", str(r.n_matching), _f(r.precision)]
        for i, r in enumerate(s.results, start=1)
    ]
    verdict = "meets" if s.mean_precision >= s.target else "is below"
    return [
        "## Search",
        "",
        f"Each query is embedded with the semantic model and ranked by cosine against the "
        f"`{s.view}` vectors (what the site searches). Precision@{s.k} is the share of the top "
        f"{s.k} that satisfy every label filter (a `|` means any of those values).",
        "",
        *_table(["#", "Query", "Filters", "Matching goals", f"P@{s.k}"], rows),
        "",
        f"Mean precision@{s.k}: **{_f(s.mean_precision)}**, which {verdict} the target of "
        f"{_f(s.target)}.",
        "",
    ]


def _figures_section(m: EvalMetrics) -> list[str]:
    if not m.figures:
        return ["## Showcase neighbours", "", "No showcase goals in this dataset.", ""]
    lines = [
        "## Showcase neighbours",
        "",
        "Showcase goals (black) and their nearest geometry neighbours on the pitch.",
        "",
    ]
    lines += [f"![{path}]({path})" for path in m.figures]
    return [*lines, ""]


def render_report(cfg: Config, m: EvalMetrics) -> str:
    lines = [
        "# Evaluation",
        "",
        "Do neighbouring stars share how the goal was scored?",
        "",
        f"{m.n_goals} goals on the map; written by `uv run xgalaxy eval`.",
        "",
        *_labels_section(cfg, m),
        *_ablation_section(m),
        *_cluster_section(m),
        *_search_section(m),
        *_figures_section(m),
        "## Reproducibility",
        "",
        f"Seeded and tie-broken by goal id; `metrics.json` holds these numbers. Each run "
        f"compares with the previous `metrics.json` (tolerance {cfg.eval.rerun_tolerance}); "
        "`uv run xgalaxy eval --check` fails instead of overwriting when they drift.",
    ]
    return "\n".join(lines) + "\n"

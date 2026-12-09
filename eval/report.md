# Evaluation

Do neighbouring stars share how the goal was scored?

7244 goals on the map; written by `uv run xgalaxy eval`.

## Labels

How each goal was scored, from gold. None of these fields is fed to the geometry view; the finish view states some of them on purpose (see the ablation).
Distances use StatsBomb pitch units (yards) x 0.9144 m.

| Label | Definition | Size | Random agreement |
|---|---|---|---|
| `technique` | StatsBomb shot technique | 7 values | 0.143 |
| `body_part` | StatsBomb shot body part | 4 values | 0.250 |
| `play_pattern` | StatsBomb play pattern of the possession | 9 values | 0.111 |
| `shot_type` | StatsBomb shot type | 4 values | 0.250 |
| `long_range` | shot taken more than 25 m from the goal centre | 286 goals | 0.500 |
| `team_move` | at least 8 passes in the build-up | 1787 goals | 0.500 |
| `solo_run` | scorer's own carries and dribbles cover at least 30 m, with at most 1 pass in the build-up | 58 goals | 0.500 |
| `cutback` | a pass in the build-up is a cut-back | 309 goals | 0.500 |
| `header` | body part is Head | 1101 goals | 0.500 |

## Ablation: agreement@10

Share of a goal's 10 nearest neighbours with the same label value, averaged per value and then over values (macro). `random` is the expected score of uniformly random neighbours, i.e. the label prior.

† The view's input states this label outright (a category or flag in its text, `eval.stated_labels`), so agreement on it is partly given. Held-out mean averages only the labels the row does not state; fused states what its weighted views state.

| View | technique | body_part | play_pattern | shot_type | long_range | team_move | solo_run | cutback | header | Mean | Held-out mean |
|---|---|---|---|---|---|---|---|---|---|---|---|
| random | 0.143 | 0.250 | 0.111 | 0.250 | 0.500 | 0.500 | 0.500 | 0.500 | 0.500 | **0.361** | **0.361** |
| geometry | 0.180 | 0.381 | 0.430 | 0.777 | 0.735 | 0.839 | 0.577 | 0.633 | 0.718 | **0.585** | **0.585** |
| semantic-template | 0.155 | 0.312 | 0.137 | 0.298 | 0.511 | 0.555 | 0.509 | 0.502 † | 0.531 | **0.390** | **0.376** |
| semantic-masked | 0.154 | 0.311 | 0.149 | 0.321 | 0.521 | 0.637 | 0.521 | 0.569 † | 0.541 | **0.414** | **0.394** |
| semantic-full | 0.321 † | 0.421 † | 0.274 † | 0.487 † | 0.550 | 0.575 | 0.514 | 0.546 † | 0.709 † | **0.488** | **0.546** |
| finish | 0.995 † | 0.832 † | 0.276 | 0.849 † | 0.753 † | 0.546 | 0.557 † | 0.819 † | 0.998 † | **0.736** | **0.411** |
| fused | 0.873 † | 0.679 † | 0.382 | 0.850 † | 0.741 † | 0.782 | 0.599 † | 0.760 † | 0.996 † | **0.740** | **0.582** |

Stated labels: semantic-template: cutback; semantic-masked: cutback; semantic-full: technique, body_part, play_pattern, shot_type, cutback, header; finish: technique, body_part, shot_type, long_range, solo_run, cutback, header; fused: technique, body_part, shot_type, long_range, solo_run, cutback, header.

Below random: none.

## Context: what neighbours share besides the labels (share of 10 neighbours)

Same team and same competition show whether a view groups goals by who and where they were scored rather than how (lower is better; `random` is chance). The last column takes open-play goals with an unusual technique (anything but Normal: volleys, half-volleys, chips, overhead kicks, diving headers, backheels) and asks how many of their neighbours used the same technique; finish and fused state the technique, so there it is partly given.

| View | Same team | Same competition | Unusual technique, open play |
|---|---|---|---|
| random | 0.042 | 0.204 | 0.088 |
| geometry | 0.050 | 0.217 | 0.119 |
| semantic-template | 0.817 | 0.970 | 0.105 |
| semantic-masked | 0.638 | 0.738 | 0.104 |
| semantic-full | 0.612 | 0.700 | 0.377 |
| finish | 0.052 | 0.216 | 0.999 |
| fused | 0.054 | 0.215 | 0.969 |

## Cluster quality

47 HDBSCAN clusters (fused view); noise share **0.038**.
NMI is computed over clustered goals only (noise belongs to no cluster); read it with the noise share. The shuffled column permutes cluster labels (seeded), which gives the score of chance.

| Label | NMI | NMI, shuffled clusters |
|---|---|---|
| `technique` | 0.394 | 0.009 |
| `body_part` | 0.203 | 0.004 |
| `play_pattern` | 0.196 | 0.010 |
| `shot_type` | 0.225 | 0.004 |
| `long_range` | 0.031 | 0.002 |
| `team_move` | 0.042 | 0.002 |
| `solo_run` | 0.008 | 0.002 |
| `cutback` | 0.046 | 0.001 |
| `header` | 0.211 | 0.002 |

## Search

Each query is embedded with the semantic model and ranked by cosine against the `semantic_full` vectors (what the site searches). Precision@10 is the share of the top 10 that satisfy every label filter (a `|` means any of those values).

| # | Query | Filters | Matching goals | P@10 |
|---|---|---|---|---|
| 1 | header from a corner | `body_part=Head, play_pattern=From Corner` | 397 | 0.900 |
| 2 | header from a free kick | `body_part=Head, play_pattern=From Free Kick` | 270 | 0.600 |
| 3 | header from a long throw-in | `body_part=Head, play_pattern=From Throw In` | 145 | 0.700 |
| 4 | diving header | `technique=Diving Header` | 56 | 1.000 |
| 5 | penalty kick | `shot_type=Penalty` | 577 | 1.000 |
| 6 | left-footed penalty | `shot_type=Penalty, body_part=Left Foot` | 165 | 0.500 |
| 7 | direct free kick goal | `shot_type=Free Kick` | 232 | 1.000 |
| 8 | left-footed free kick over the wall | `shot_type=Free Kick, body_part=Left Foot` | 103 | 0.300 |
| 9 | long-range strike from outside the box | `long_range=true` | 286 | 0.200 |
| 10 | right-footed shot from distance | `long_range=true, body_part=Right Foot` | 189 | 0.000 |
| 11 | chip over the goalkeeper | `technique=Lob` | 181 | 0.300 |
| 12 | bicycle kick | `technique=Overhead Kick` | 33 | 0.000 |
| 13 | backheel finish | `technique=Backheel` | 27 | 0.900 |
| 14 | left-footed volley | `technique=Volley, body_part=Left Foot` | 183 | 0.300 |
| 15 | half volley | `technique=Half Volley` | 901 | 1.000 |
| 16 | volley from a corner | `technique=Volley|Half Volley, play_pattern=From Corner` | 267 | 1.000 |
| 17 | goal on the counter-attack | `play_pattern=From Counter` | 477 | 1.000 |
| 18 | goal after a long passing move | `team_move=true` | 1787 | 0.900 |
| 19 | solo run past several defenders | `solo_run=true` | 58 | 0.300 |
| 20 | cutback finished first time | `cutback=true` | 309 | 1.000 |

Mean precision@10: **0.645**, which meets the target of 0.600.

## Showcase neighbours

Showcase goals (black) and their nearest geometry neighbours on the pitch.

![figures/showcase_1_f7c68c94-1db5-477f-aabe-f97733605571.png](figures/showcase_1_f7c68c94-1db5-477f-aabe-f97733605571.png)
![figures/showcase_2_bf03dfcf-f281-4646-98de-620649a1308b.png](figures/showcase_2_bf03dfcf-f281-4646-98de-620649a1308b.png)
![figures/showcase_3_2cb44ea0-08a7-462d-aa08-ba89c1f6ef17.png](figures/showcase_3_2cb44ea0-08a7-462d-aa08-ba89c1f6ef17.png)
![figures/showcase_4_bc51838b-e9eb-422f-8e73-c8409f40b5b4.png](figures/showcase_4_bc51838b-e9eb-422f-8e73-c8409f40b5b4.png)
![figures/showcase_5_526c3ca4-4c66-4849-bd52-3b0e21b8823c.png](figures/showcase_5_526c3ca4-4c66-4849-bd52-3b0e21b8823c.png)
![figures/showcase_6_ef86f4d9-7acd-4ed0-a5ec-9129079e8fbe.png](figures/showcase_6_ef86f4d9-7acd-4ed0-a5ec-9129079e8fbe.png)

## Reproducibility

Seeded and tie-broken by goal id; `metrics.json` holds these numbers. Each run compares with the previous `metrics.json` (tolerance 0.01); `uv run xgalaxy eval --check` fails instead of overwriting when they drift.

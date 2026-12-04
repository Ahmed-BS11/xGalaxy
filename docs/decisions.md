# Decisions log

One line per change to a default or to the spec: date · what · from → to · why.

- 2026-12-04 · Architecture · backend API → fully static site · In-browser semantic search (jina-embeddings-v2-base-en via transformers.js), event-data replays + curated YouTube embeds, GitHub Pages hosting, minimal tooling.
- 2026-12-04 · LLM models · unset → `claude-haiku-5-5` for descriptions and constellation names · Small, cheap model for bulk offline batch jobs.
- 2026-12-04 · source.commit · null → `4b73468fc5b0f1950f9f66fada70ad3a4f9327cb` · Pin open-data to the commit the test fixture was taken from (master, 2026-09-07).
- 2026-12-04 · Gold input · silver → raw match JSON (`transform/raw.py`) · Gold needs nested fields (shot.freeze_frame, 360 frames, related events) that a flat silver table would drop; silver stays the typed, flat analytics table. This also lets silver and gold be built in parallel.
- 2026-12-04 · score_before shape · one column → `score_before_team` + `score_before_opponent` (+ `game_state`, `is_winning_goal`) · Typed ints are easier to filter and validate than a "1-0" string.
- 2026-12-04 · set_piece_origin · every restart → Corner / Free Kick / Throw-in (+ Penalty, Direct Free Kick, Direct Corner from shot.type) · A long build-up that began with a goal kick or kick-off is open play, not a set-piece goal.
- 2026-12-04 · is_winning_goal · — → classic winner (team won and score_before_team == opponent's final score) · Exactly one winner per won match, matching "put the team ahead for good".
- 2026-12-04 · Chain for turnovers · shot only → shooting team's run back to the other team's last on-ball action · StatsBomb sometimes keeps the possession with the team that lost the ball; ~200 goals (counters, solo runs) would otherwise lose their build-up.
- 2026-12-04 · Dataset curation · all competitions → curated subset (`curation.competition_genders`) · One consistent set of competitions for the map; bronze keeps the full raw mirror.
- 2026-12-04 · Non-goal shots · stretch → stays stretch · 7244 goals vs threshold 5000
- 2026-12-04 · torch build · default (CUDA) → CPU-only wheels from the PyTorch CPU index · The 137M-parameter embedding model runs fine on CPU; CI and fresh clones avoid multi-GB CUDA downloads.
- 2026-12-04 · transformers · latest → `>=4.44,<5` · jina-embeddings-v2 remote code imports `transformers.onnx`, which transformers 5 removed.
- 2026-12-04 · Embedding defaults · — → `geometry.version: g1`, `semantic.version: s1`, LLM cache in `data/cache/llm`, 5 retries, 300 output tokens, embed batch 32, $5 approval gate for full LLM runs · Versions are stored per vector so stale embeddings are detectable; the gate keeps bulk spend explicit.
- 2026-12-04 · LLM provider · Anthropic (`claude-haiku-5-5`) → Gemini (`google-genai`, flash-lite tier) for descriptions and constellation names · Key availability; the flash-lite tier is cheap and has a free quota. Several goal cards per request keep the request count within rate limits.
- 2026-12-04 · Geometry block weighting · raw weights → each standardized block scaled by sqrt(weight / width) · The 64-column path block would otherwise outweigh the ~20 scalars by width alone; this makes `path_weight` / `scalar_weight` each block's share of the variance PCA sees.
- 2026-12-04 · Geometry view inputs · — → only goal location, end placement, xG, chain coordinates/timing/cross/through-ball flags and freeze-frame positions · `is_penalty`, `set_piece_origin` and chain `pass_type` / `pass_height` are derived from the eval labels, so they are excluded along with the labels themselves.
- 2026-12-04 · eval.showcase_neighbours, eval.figure_dpi · — → 5, 120 · Five neighbours stay readable on one pitch; 120 dpi keeps each committed figure well under 200 KB.
- 2026-12-04 · eval.showcase_goal_ids · [] → 6 goals · Famous goals covering distinct shapes, used to eyeball the geometry neighbours in `eval/figures/` (minutes as stored in gold):
  - `f7c68c94-1db5-477f-aabe-f97733605571` · Maradona v England, World Cup 1986 quarter-final, 54' · solo run: a carry-and-dribble run from his own half.
  - `bf03dfcf-f281-4646-98de-620649a1308b` · Nico Williams v England, Euro 2024 final, 46' · team move: 10 passes across 8 players before the finish.
  - `2cb44ea0-08a7-462d-aa08-ba89c1f6ef17` · Messi v Manchester United, Champions League 2011 final, 53' · long-range strike from outside the box.
  - `bc51838b-e9eb-422f-8e73-c8409f40b5b4` · Messi v Manchester United, Champions League 2009 final, 69' · header from a cross.
  - `526c3ca4-4c66-4849-bd52-3b0e21b8823c` · Cristiano Ronaldo v Spain, World Cup 2018 group stage, 87' · set piece: direct free kick.
  - `ef86f4d9-7acd-4ed0-a5ec-9129079e8fbe` · Di María v France, World Cup 2022 final, 35' · counter-attack down the left.
- 2026-12-04 · semantic.description_model / naming_model · `gemini-flash-lite-latest` → `gemini-3.5-flash-lite` · The `-latest` alias returns 404 on the v1 API; `models.get` reports `gemini-3.5-flash-lite` as version `3.5-flash-lite-07-2026` (the API exposes no date-suffixed id, so the stable id is pinned and its version is recorded here).
- 2026-12-04 · LLM prices · — → input $0.30, output $2.50 per 1M tokens (`semantic.input_price_per_mtok`, `output_price_per_mtok`) · Paid-tier standard prices of `gemini-3.5-flash-lite` on the official Gemini API pricing page (https://ai.google.dev/gemini-api/docs/pricing, now served at https://aistudio.google.com/docs/pricing; checked 2026-12-04); thinking tokens are billed as output. Free-tier use costs nothing, so the report shows an upper bound.
- 2026-12-04 · LLM request shape · one Message Batch request per goal (`semantic.batch`, `max_output_tokens: 300`) → `semantic.cards_per_request: 20` goal cards per request with JSON-schema output, `max_output_tokens_per_card: 200` · Fewer requests fit free-tier rate limits; the request cap scales with the cards it carries (thinking tokens count against it).
- 2026-12-04 · semantic.requests_per_minute · — → 10 · Assumption, not a published number: the Gemini docs show free-tier quotas only in AI Studio. Raise it once the project's quota is known.
- 2026-12-04 · LLM retries · — → backoff `retry_base_delay_s: 2` doubling up to `retry_max_delay_s: 120`, honouring a 429's `retryDelay`; `max_retries: 5` also bounds re-asks for goals missing or invalid in an answer · Demand spikes (503) were frequent in testing and resolved within seconds.

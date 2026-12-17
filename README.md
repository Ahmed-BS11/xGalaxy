<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/wordmark-dark.png">
    <img src="docs/images/wordmark-light.png" alt="xGalaxy" width="420">
  </picture>
</h1>

<p align="center">
  <b>7,244 football goals, mapped as a sky you can fly through.</b><br>
  Goals built the same way gather into constellations. The less likely a goal was, the brighter it shines.
</p>

<p align="center">
  <a href="https://ahmed-bs11.github.io/xGalaxy/"><b>Open the sky →</b></a>
</p>

<p align="center">
  <a href="https://github.com/Ahmed-BS11/xGalaxy/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Ahmed-BS11/xGalaxy/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-blue.svg"></a>
  <img alt="Python 3.12" src="https://img.shields.io/badge/python-3.12-3776ab.svg">
</p>

<a href="https://ahmed-bs11.github.io/xGalaxy/"><img src="docs/images/sky.webp" alt="The xGalaxy sky: thousands of goal stars grouped into named constellations such as Solo Dribble Finishes, Corner Headers and Penalty Kicks"></a>

## Every star is a goal

Each star is one goal from [StatsBomb Open Data](https://github.com/statsbomb/open-data). The goals span 17 competitions and 2,450 matches, from Maradona in 1986 to recent seasons.

- **Position** is how the goal was made: the path of the ball through the build-up and how it was finished.
- **Brightness** is 1 − xG, so an unlikely goal shines brighter than a tap-in.
- **Constellations** are 47 clusters of goals built the same way, each with a name: *Solo Dribble Finishes*, *Corner Headers*, *Lobed Finishes* and more.

There is no server. An offline Python pipeline turns raw event data into a static bundle, and the browser does the rest.

## What you can do

<table>
  <tr>
    <td width="50%"><img src="docs/images/search.webp" alt="The search palette suggesting header constellations for the query 'world cup header'"></td>
    <td width="50%"><img src="docs/images/goal.webp" alt="A selected goal with lines to its most similar goals, and its side panel with a pitch replay"></td>
  </tr>
  <tr>
    <td><b>Search in plain words.</b> Names and football terms answer instantly. An embedding model running in your browser then re-ranks the results by meaning.</td>
    <td><b>Open a goal.</b> Replay the build-up on the pitch, read how it was scored, and draw lines to its 10 closest goals.</td>
  </tr>
</table>

- **Fly.** Move with <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd>, go up and down with <kbd>E</kbd> / <kbd>Q</kbd>, and boost with <kbd>Shift</kbd>. Drag to look around, scroll to glide, and hold the mouse button to fly forward. <kbd>H</kbd> brings you home and <kbd>?</kbd> shows every control.
- **Pick a technique.** Choose *Overhead Kick* or *Backheel* from the strip under the search bar, and the camera flies to where those goals cluster.
- **Watch the real thing.** 5,958 goals play their broadcast clip, embedded from YouTube and trimmed to the moment. Each press of *Watch goal clips* flies you to the next one.
- **Compare four ways.** Similar goals can be found by the shape of the move, by the description, by how the ball was struck, or by a blend of shape and strike.
- **Share a goal.** Every selection is a link.

## How it works

```mermaid
flowchart LR
    A[StatsBomb<br/>open data] --> B[Polars tables<br/>goals + build-up chains]
    B --> C1[Geometry<br/>path of the move]
    B --> C2[Semantic<br/>LLM description]
    B --> C3[Finish<br/>how it was struck]
    C1 & C3 --> D[Fused view]
    D --> E[UMAP 3-D layout<br/>HDBSCAN constellations]
    C2 --> F[Search vectors]
    E & F --> G[Static bundle<br/>checksummed]
    G --> H[GitHub release] --> I[GitHub Pages]
```

| Stage | What happens |
|---|---|
| `ingest` | A sparse clone of StatsBomb open data, pinned to one commit, so every run sees the same data. |
| `build-gold` | Events become Polars tables: one row per goal, with its build-up chain of passes, carries and dribbles (at most 25 events or 60 s). |
| `embed` | Three views of each goal. **Geometry** resamples the move to 32 points, adds a few scalars and reduces them with PCA. **Semantic** embeds a two-sentence description written by an LLM. **Finish** embeds a templated sentence about how the ball arrived and where it went. Text embeddings use `jina-embeddings-v2-base-en`. |
| `project` | Fuses geometry and finish, finds the 10 nearest neighbours per view, lays goals out in 3-D with UMAP, clusters them with HDBSCAN, and has the LLM name each constellation. |
| `export` | Writes the bundle the site reads: binary positions, sharded goal files, int8 search vectors and a manifest with a SHA-256 for every file ([contract](docs/bundle_contract.md)). |
| `eval` | Checks that neighbouring stars really share how a goal was scored ([report](eval/report.md)). |

**Are the neighbours meaningful?** Take a goal's 10 nearest stars and count how many share its label (a header, a long-range strike, a team move…). A view that states a label outright gets it for free, so each view is scored only on the labels it does not state:

| View | Neighbours sharing the label | Random neighbours |
|---|---|---|
| Geometry | 0.585 | 0.361 |
| Fused (geometry + finish) | 0.582 | 0.361 |

The geometry view never sees technique, body part, play pattern or shot type. Even so, 78% of a goal's neighbours share its shot type. The [full ablation](eval/report.md) also checks that clusters do not simply group goals by team or competition.

**In the browser**, the site is React, three.js and react-three-fiber:

- One draw call renders every star, with a custom point shader for size, glow and highlights.
- Flight is first-person, and its eased motion doesn't depend on frame rate.
- Search uses `transformers.js` with the same embedding model as the pipeline, quantised to 111 MB and prefetched in the background on fast connections. A slow test checks that the Python and browser vectors agree to a cosine of at least 0.98.
- The first load transfers about 1.2 MB, code and data together, against a 3 MB budget that CI enforces.

## Run it locally

You need [uv](https://docs.astral.sh/uv/), Node 22 and pnpm 10.

```sh
git clone https://github.com/Ahmed-BS11/xGalaxy.git && cd xGalaxy

# The site on a 7-goal fixture bundle: no data download needed
cd web && pnpm install
XGALAXY_DATA_DIR=../tests/fixtures/bundle pnpm dev
```

To fly through the full sky locally, download the published bundle (needs the GitHub CLI and `jq`):

```sh
TAG=$(jq -r .tag web/data-release.json); ASSET=$(jq -r .asset web/data-release.json)
gh release download "$TAG" -p "$ASSET" -R Ahmed-BS11/xGalaxy
mkdir -p web/public/data && tar -xzf "$ASSET" -C web/public/data
cd web && pnpm dev
```

To rebuild the data yourself (several GB of raw events; the semantic view needs a `GEMINI_API_KEY` in `.env`):

```sh
uv sync
uv run xgalaxy all      # ingest → build-gold → embed → project → export → eval
```

## Tests

| Suite | Command | Count |
|---|---|---|
| Python: unit tests and the pipeline on a 3-match fixture | `uv run pytest` | 262 tests, offline |
| Web unit tests | `cd web && pnpm test` | 134 tests |
| End to end: real clicks, flight and search in Chromium | `cd web && pnpm test:e2e` | 28 tests |

CI runs all of them on every push, along with the bundle integrity check and the size budget, and deploys only from a green main. The test tiers are in [docs/testing.md](docs/testing.md), and every changed default has its reason in [docs/decisions.md](docs/decisions.md).

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers the setup, the checks to run and how a pull request goes from branch to deploy.

## Licence and data

The code is under the [MIT licence](LICENSE).

Match data © StatsBomb, used under the [StatsBomb Open Data licence](https://github.com/statsbomb/open-data). Raw data is never committed. Clips are YouTube embeds that play in YouTube's own player, so no video is stored or served by this project.

The deployed site counts page views with [GoatCounter](https://www.goatcounter.com), which sets no cookies and collects no personal data.

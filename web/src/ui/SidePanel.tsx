/**
 * The side panel of a selected goal: looping replay with controls, the full
 * card, description and tags, Find similar, and the on-demand Watch embed.
 */
import { useEffect, useState } from "react";
import type { InitialBundle } from "../bundle/loader";
import { NEIGHBOR_VIEWS, type GoalDetail, type Highlight, type NeighborView } from "../bundle/types";
import { Replay } from "../replay/Replay";
import { useApp } from "../state/store";
import { clusterCss } from "../scene/colors";
import { formatMinute, formatScore, formatXg, humanize, summarize } from "./format";
import { useGoal } from "./useGoal";
import { youtubeEmbedUrl, youtubeWatchUrl } from "./youtube";

function useHighlight(row: number | null): Highlight | null {
  const client = useApp((s) => s.client);
  const [map, setMap] = useState<Map<number, Highlight> | null>(null);
  useEffect(() => {
    if (row === null || !client || map) return;
    let live = true;
    client
      .highlights()
      .then((m) => live && setMap(m))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [row, client, map]);
  return row !== null ? (map?.get(row) ?? null) : null;
}

function Watch({ highlight }: { highlight: Highlight }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [highlight.row]);
  return (
    <section className="panel-section watch" data-testid="watch">
      <h3>Watch</h3>
      {open ? (
        <div className="watch-frame">
          <iframe
            src={youtubeEmbedUrl(highlight)}
            title="Goal highlight"
            allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      ) : (
        <button type="button" className="button" onClick={() => setOpen(true)} data-testid="watch-button">
          ▶ Watch the official highlight
        </button>
      )}
      <a className="watch-link" href={youtubeWatchUrl(highlight)} target="_blank" rel="noopener noreferrer" data-testid="watch-on-youtube">
        Watch on YouTube ↗
      </a>
    </section>
  );
}

function Facts({ goal }: { goal: GoalDetail }) {
  const c = goal.card;
  const rows: [string, string][] = [
    ["Date", c.date],
    ["Stage", c.competition_stage],
    ["Score", `${formatScore(c.score_before)} → ${formatScore(c.score_after)} (final ${formatScore(c.final_score)})`],
    ["Game state", humanize(c.game_state) + (c.is_winning_goal ? " · winner" : "")],
    ["xG", formatXg(c.xg)],
    ["Technique", c.technique],
    ["Body part", c.body_part],
    ["Shot type", c.shot_type],
    ["Play pattern", c.play_pattern],
    ...(c.set_piece_origin ? ([["Set piece", c.set_piece_origin]] as [string, string][]) : []),
    ["Build-up", `${c.n_passes} passes · ${c.chain_duration_s.toFixed(1)} s`],
  ];
  return (
    <dl className="facts">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What each similarity view compares, in plain words (tooltips of the view switch). */
export const VIEW_HINTS: Record<NeighborView, string> = {
  geometry: "Same shape of move: where the build-up went and where the shot came from",
  semantic: "Similar story in the written description of the goal",
  finish: "Same finish: technique, body part, delivery, distance and placement",
  fused: "Move and finish together (the map's own layout)",
};

function Similar({ bundle, row }: { bundle: InitialBundle; row: number }) {
  const similar = useApp((s) => s.similar);
  const view = useApp((s) => s.view);
  const setSimilar = useApp((s) => s.setSimilar);
  const setView = useApp((s) => s.setView);
  const select = useApp((s) => s.select);
  const rows = bundle.neighbors.views[view][row] ?? [];
  return (
    <section className="panel-section similar">
      <div className="similar-head">
        <button
          type="button"
          className={`button ${similar ? "button-on" : ""}`}
          aria-pressed={similar}
          onClick={() => setSimilar(!similar)}
          data-testid="find-similar"
        >
          ✦ Find similar
        </button>
        <div className="segmented" role="radiogroup" aria-label="Similarity view">
          {NEIGHBOR_VIEWS.map((v: NeighborView) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={view === v}
              className={view === v ? "on" : ""}
              onClick={() => {
                setView(v);
                setSimilar(true);
              }}
              title={`${VIEW_HINTS[v]} (${bundle.neighbors.sources[v]} embedding)`}
              data-testid={`view-${v}`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {similar ? (
        rows.length > 0 ? (
          <ol className="neighbor-list" data-testid="neighbor-list">
            {rows.map((r) => {
              const s = summarize(bundle, r);
              return (
                <li key={r}>
                  <button type="button" onClick={() => select(r)}>
                    <span className="dot" style={{ background: clusterCss(bundle.cluster[r]!) }} />
                    <span className="n-player">{s.player}</span>
                    <span className="n-meta muted">
                      {s.team} · {s.competition} {s.season} · xG {formatXg(s.xg)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="muted">No {view} neighbours for this goal.</p>
        )
      ) : null}
    </section>
  );
}

export function SidePanel({ bundle }: { bundle: InitialBundle }) {
  const selected = useApp((s) => s.selected);
  const select = useApp((s) => s.select);
  const { goal, error } = useGoal(selected);
  const highlight = useHighlight(selected);
  if (selected === null) return null;
  const s = summarize(bundle, selected);
  const cluster = bundle.cluster[selected]!;
  const constellation = bundle.meta.constellations.find((c) => c.id === cluster);
  return (
    <aside className="side-panel" data-testid="side-panel" aria-label="Goal details">
      <header className="panel-head">
        <div>
          <h2>{s.player}</h2>
          <p>
            {s.team} <span className="muted">v</span> {s.opponent} · {formatMinute(s.minute)}
          </p>
          <p className="muted">
            {s.competition} {s.season}
            {constellation ? (
              <>
                {" · "}
                <span style={{ color: clusterCss(cluster) }} title={constellation.blurb}>
                  {constellation.name}
                </span>
              </>
            ) : (
              " · field star"
            )}
          </p>
        </div>
        <button type="button" className="icon-button" onClick={() => select(null)} aria-label="Close panel" data-testid="close-panel">
          ✕
        </button>
      </header>
      {goal ? (
        <>
          <Replay key={goal.goal_id} goal={goal} size="large" />
          {goal.description ? <p className="description">{goal.description}</p> : null}
          <ul className="tags" aria-label="Tags">
            <li className="tag tag-person">⚽ {goal.scorer}</li>
            {goal.assister ? <li className="tag tag-person">↗ {goal.assister}</li> : null}
            {goal.tags.map((t) => (
              <li key={t} className="tag">
                {t}
              </li>
            ))}
          </ul>
          <Facts goal={goal} />
        </>
      ) : error ? (
        <p className="error">Could not load this goal: {error}</p>
      ) : (
        <div className="replay replay-large replay-placeholder" aria-hidden="true" />
      )}
      <Similar bundle={bundle} row={selected} />
      {highlight ? <Watch highlight={highlight} /> : null}
    </aside>
  );
}

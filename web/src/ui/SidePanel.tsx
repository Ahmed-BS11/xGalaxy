/**
 * The side panel of a selected goal: its real footage when it has a curated
 * clip (the looping replay one tap away), else the replay; the full card,
 * description and tags, Find similar, and a link to the video on YouTube.
 */
import { useState } from "react";
import type { InitialBundle } from "../bundle/loader";
import { NEIGHBOR_VIEWS, type GoalDetail, type Highlight, type NeighborView } from "../bundle/types";
import { Replay } from "../replay/Replay";
import { useApp } from "../state/store";
import { clusterCss } from "../scene/colors";
import { formatMinute, formatScore, formatXg, humanize, summarize } from "./format";
import { useGoal } from "./useGoal";
import { useClip, useClips } from "../state/clips";
import { ClipBox } from "./ClipPreview";
import { youtubeWatchUrl } from "./youtube";
import { CloseIcon, PlayIcon } from "./icons";
import { ExternalIcon, SimilarIcon } from "./panelIcons";
import "./panels.css";

/**
 * The panel's media: the goal's real footage when it has a playable clip, large
 * and with controls, and the event-data replay one tap away; the replay alone
 * otherwise. A clip the player refuses here falls back to the replay.
 */
function PanelMedia({ goal, clip, highlight }: { goal: GoalDetail | null; clip: Highlight | null; highlight: Highlight | null }) {
  const [mode, setMode] = useState<"video" | "replay">("video");
  const showVideo = clip !== null && mode === "video";
  const replay = goal ? (
    <Replay key={goal.goal_id} goal={goal} size="large" />
  ) : (
    <div className="replay replay-large replay-placeholder" aria-hidden="true" />
  );
  return (
    <section className="panel-media" data-testid="panel-media">
      {clip || highlight ? (
        <div className="media-bar">
          {clip ? (
            <div className="panel-seg" role="radiogroup" aria-label="Media">
              {(["video", "replay"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  className={mode === m ? "on" : ""}
                  onClick={() => setMode(m)}
                  data-testid={`media-${m}`}
                >
                  {m === "video" ? "Video" : "Replay"}
                </button>
              ))}
            </div>
          ) : null}
          {highlight ? <Watch highlight={highlight} /> : null}
        </div>
      ) : null}
      {showVideo ? (
        <div className="watch-frame">
          <ClipBox key={clip.row} kind="panel" highlight={clip} poster />
        </div>
      ) : (
        replay
      )}
    </section>
  );
}

/** The goal on youtube.com: the full video with sound, also for clips this site may not embed. */
function Watch({ highlight }: { highlight: Highlight }) {
  return (
    <div className="watch" data-testid="watch">
      <a className="watch-link" href={youtubeWatchUrl(highlight)} target="_blank" rel="noopener noreferrer" data-testid="watch-on-youtube">
        Watch on YouTube
        <ExternalIcon />
      </a>
    </div>
  );
}

/** The match context of the goal; the shot itself is in the stat row above the media. */
function Facts({ goal }: { goal: GoalDetail }) {
  const c = goal.card;
  const rows: [string, string][] = [
    ["Date", c.date],
    ["Stage", c.competition_stage],
    ["Score", `${formatScore(c.score_before)} → ${formatScore(c.score_after)}, final ${formatScore(c.final_score)}`],
    ["Game state", humanize(c.game_state) + (c.is_winning_goal ? " · winner" : "")],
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
  const clips = useClips((s) => s.clips);
  const rows = bundle.neighbors.views[view][row] ?? [];
  return (
    <section className="panel-section similar" aria-labelledby="similar-label">
      <h3 id="similar-label" className="panel-label">
        Similar goals
      </h3>
      <div className="similar-head">
        <button
          type="button"
          className={`panel-button${similar ? " is-on" : ""}`}
          aria-pressed={similar}
          onClick={() => setSimilar(!similar)}
          data-testid="find-similar"
        >
          <SimilarIcon />
          Find similar
        </button>
        <div className="panel-seg" role="radiogroup" aria-label="Similarity view">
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
                  <button type="button" className="result" onClick={() => select(r)}>
                    <span className="dot" style={{ background: clusterCss(bundle.cluster[r]!) }} aria-hidden="true" />
                    <span className="result-main">
                      <span className="result-player">{s.player}</span>
                      <span className="result-meta">
                        {s.team} v {s.opponent} · {s.competition} {s.season}
                      </span>
                    </span>
                    <span className="result-side">
                      {clips?.has(r) ? (
                        <span className="result-clip" title="Has a video clip" aria-label="Has a video clip" role="img">
                          <PlayIcon />
                        </span>
                      ) : null}
                      <span className="result-xg">xG {formatXg(s.xg)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="panel-empty">No {view} neighbours for this goal.</p>
        )
      ) : (
        <p className="panel-empty">List the goals most like this one and draw lines to them, by the view chosen above.</p>
      )}
    </section>
  );
}

export function SidePanel({ bundle }: { bundle: InitialBundle }) {
  const selected = useApp((s) => s.selected);
  const select = useApp((s) => s.select);
  const { goal, error } = useGoal(selected);
  const highlight = useClip(selected);
  const blocked = useClips((st) => (highlight ? st.blocked.has(highlight.row) : false));
  if (selected === null) return null;
  const s = summarize(bundle, selected);
  const cluster = bundle.cluster[selected]!;
  const constellation = bundle.meta.constellations.find((c) => c.id === cluster);
  const loaded = goal && goal.row === selected ? goal : null;
  const stats: [string, string][] = [
    ["Minute", formatMinute(s.minute)],
    ["xG", formatXg(s.xg)],
    ["Technique", s.isPenalty ? "Penalty" : s.technique],
    ["Body part", s.bodyPart],
  ];
  return (
    <aside className="side-panel" data-testid="side-panel" aria-label="Goal details">
      <header className="panel-head">
        <p className="panel-eyebrow">
          {constellation ? (
            <span className="panel-constellation" title={constellation.blurb}>
              <span className="dot" style={{ background: clusterCss(cluster) }} aria-hidden="true" />
              {constellation.name}
            </span>
          ) : (
            <span className="panel-constellation">
              <span className="dot dot-field" aria-hidden="true" />
              Field star
            </span>
          )}
        </p>
        <button type="button" className="panel-close" onClick={() => select(null)} aria-label="Close panel" data-testid="close-panel">
          <CloseIcon />
        </button>
        <h2>{s.player}</h2>
        <p className="panel-match">
          {s.team} <span className="panel-v">v</span> {s.opponent}
        </p>
        <p className="panel-context">
          {s.competition} · {s.season}
        </p>
      </header>
      <dl className="panel-stats">
        {stats.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <PanelMedia key={selected} goal={loaded} clip={highlight && !blocked ? highlight : null} highlight={highlight} />
      {goal ? (
        <>
          {goal.description ? <p className="description">{goal.description}</p> : null}
          {goal.assister || goal.scorer !== s.player ? (
            <p className="panel-people">
              {goal.scorer !== s.player ? (
                <span>
                  Scored by <strong>{goal.scorer}</strong>
                </span>
              ) : null}
              {goal.assister ? (
                <span>
                  Assisted by <strong>{goal.assister}</strong>
                </span>
              ) : null}
            </p>
          ) : null}
          {goal.tags.length > 0 ? (
            <ul className="tags" aria-label="Tags">
              {goal.tags.map((t) => (
                <li key={t} className="tag">
                  {t}
                </li>
              ))}
            </ul>
          ) : null}
          <section className="panel-section" aria-labelledby="details-label">
            <h3 id="details-label" className="panel-label">
              Match
            </h3>
            <Facts goal={goal} />
          </section>
        </>
      ) : error ? (
        <p className="error">Could not load this goal: {error}</p>
      ) : null}
      <Similar bundle={bundle} row={selected} />
    </aside>
  );
}

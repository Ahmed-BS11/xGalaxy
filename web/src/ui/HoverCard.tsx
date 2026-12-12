/**
 * The small card that follows the pointer over a star, with a mini replay
 * that plays once as soon as the goal's shard has loaded. Goals with a curated
 * clip lay a muted real-footage preview over the replay once the pointer rests,
 * unless that goal is already open in the side panel; if the player reports the
 * clip blocked, the replay stays. Resting on a clip star also warms the
 * connection to the player, for the preview and for the panel a click opens.
 */
import { useEffect } from "react";
import type { InitialBundle } from "../bundle/loader";
import { Replay } from "../replay/Replay";
import { SETTINGS } from "../settings";
import { useClip, useClips } from "../state/clips";
import { useApp } from "../state/store";
import { ClipBox, useSettled, warmClipEmbed } from "./ClipPreview";
import { formatMinute, formatXg, summarize } from "./format";
import { PlayIcon } from "./icons";
import { useGoal } from "./useGoal";
import "./panels.css";

const CARD_W = 340;
// Roughly the card's rendered height, to keep it on screen; the hint line of clip goals adds a little.
const CARD_H = 340;
const OFFSET = 18;

export function HoverCard({ bundle }: { bundle: InitialBundle }) {
  const hover = useApp((s) => s.hover);
  const { goal } = useGoal(hover?.row ?? null, SETTINGS.hover.delayMs);
  const clip = useClip(hover?.row ?? null);
  const blocked = useClips((s) => (clip ? s.blocked.has(clip.row) : false));
  const selected = useApp((s) => s.selected);
  // The selected goal already plays in the side panel; a second player would only cost bandwidth.
  const playable = clip && !blocked && clip.row !== selected ? clip : null;
  const showClip = useSettled(playable ? playable.row : null, SETTINGS.hover.clipDelayMs);
  // Connect while the clip delay runs: the preview, or the panel after a click, then skips DNS and TLS.
  useEffect(() => {
    if (playable) warmClipEmbed(playable);
  }, [playable]);
  // The open goal's details are already in the side panel, which the card would cover.
  if (!hover || hover.row === selected) return null;
  const c = summarize(bundle, hover.row);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = hover.x + OFFSET + CARD_W > vw ? hover.x - OFFSET - CARD_W : hover.x + OFFSET;
  const top = Math.min(Math.max(8, hover.y - CARD_H / 2), vh - CARD_H - 8);
  return (
    <aside className="hover-card" style={{ left, top, width: CARD_W }} data-testid="hover-card" aria-live="polite">
      <header className="hover-head">
        <strong className="hover-player">{c.player}</strong>
        <span className="hover-minute">{formatMinute(c.minute)}</span>
      </header>
      <p className="hover-teams">
        {c.team} <span className="panel-v">v</span> {c.opponent}
      </p>
      <p className="hover-meta">
        <span>
          {c.competition} · {c.season}
        </span>
        {playable ? (
          <span className="clip-badge">
            <PlayIcon size={8} />
            clip
          </span>
        ) : null}
      </p>
      <div className="hover-media">
        {goal && goal.row === hover.row ? (
          <Replay key={goal.goal_id} goal={goal} size="mini" />
        ) : (
          <div className="replay replay-mini replay-placeholder" aria-hidden="true" />
        )}
        {/* Over the replay, which stays as the backdrop while the player loads. */}
        {playable && showClip && playable.row === hover.row ? (
          <ClipBox key={playable.row} kind="hover" highlight={playable} />
        ) : null}
      </div>
      {playable ? <p className="hover-hint">Click the star to keep watching, with sound.</p> : null}
      <dl className="hover-facts">
        <div>
          <dt>xG</dt>
          <dd>{formatXg(c.xg)}</dd>
        </div>
        <div>
          <dt>Technique</dt>
          <dd>{c.isPenalty ? "Penalty" : c.technique}</dd>
        </div>
        <div>
          <dt>Body part</dt>
          <dd>{c.bodyPart}</dd>
        </div>
      </dl>
    </aside>
  );
}

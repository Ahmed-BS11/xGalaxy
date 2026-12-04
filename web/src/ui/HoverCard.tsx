/**
 * The small card that follows the pointer over a star, with a mini replay
 * that plays once as soon as the goal's shard has loaded.
 */
import type { InitialBundle } from "../bundle/loader";
import { Replay } from "../replay/Replay";
import { SETTINGS } from "../settings";
import { useApp } from "../state/store";
import { formatMinute, formatXg, summarize } from "./format";
import { useGoal } from "./useGoal";

const CARD_W = 280;
const CARD_H = 290;
const OFFSET = 18;

export function HoverCard({ bundle }: { bundle: InitialBundle }) {
  const hover = useApp((s) => s.hover);
  const { goal } = useGoal(hover?.row ?? null, SETTINGS.hover.delayMs);
  if (!hover) return null;
  const c = summarize(bundle, hover.row);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = hover.x + OFFSET + CARD_W > vw ? hover.x - OFFSET - CARD_W : hover.x + OFFSET;
  const top = Math.min(Math.max(8, hover.y - CARD_H / 2), vh - CARD_H - 8);
  return (
    <aside className="hover-card" style={{ left, top, width: CARD_W }} data-testid="hover-card" aria-live="polite">
      <header>
        <strong className="hover-player">{c.player}</strong>
        <span className="hover-minute">{formatMinute(c.minute)}</span>
      </header>
      <p className="hover-teams">
        {c.team} <span className="muted">v</span> {c.opponent}
      </p>
      <p className="hover-meta muted">
        {c.competition} {c.season}
      </p>
      {goal && goal.row === hover.row ? (
        <Replay key={goal.goal_id} goal={goal} size="mini" />
      ) : (
        <div className="replay replay-mini replay-placeholder" aria-hidden="true" />
      )}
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

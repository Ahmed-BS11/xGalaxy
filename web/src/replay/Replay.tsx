/**
 * The goal replay: an SVG pitch that animates the build-up and the finish.
 *
 * One component in two sizes. The mini replay (hover card) autoplays once; the
 * large one (side panel) loops and has play / pause / scrub. Everything drawn is
 * a pure function of the timeline value T (see timeline.ts), so the three modes
 * only differ in how T moves.
 */
import { useId, useMemo } from "react";
import type { GoalDetail, ReplayStep } from "../bundle/types";
import { SETTINGS } from "../settings";
import { PauseIcon, PlayFilledIcon } from "../ui/panelIcons";
import { PitchMarkings } from "./Pitch";
import {
  activeStep,
  ballPosition,
  buildSchedule,
  easeInOut,
  freezeOpacity,
  freezePlayers,
  goalShotIndex,
  lerp,
  stepEnd,
  stepProgress,
} from "./timeline";
import { useTimeline, type PlayMode } from "./useTimeline";

export type ReplaySize = "mini" | "large";

export interface ReplayProps {
  goal: GoalDetail;
  size: ReplaySize;
  mode?: PlayMode;
  controls?: boolean;
}

const STEP_LABEL: Record<ReplayStep["type"], string> = {
  Pass: "Pass",
  Carry: "Carry",
  Dribble: "Dribble",
  Shot: "Shot",
};

export function Replay({ goal, size, mode = size === "mini" ? "once" : "loop", controls = size === "large" }: ReplayProps) {
  const { replay } = SETTINGS;
  const schedule = useMemo(() => buildSchedule(goal.chain, replay), [goal, replay]);
  const players = useMemo(() => freezePlayers(goal.freeze), [goal]);
  const timeline = useTimeline({
    durationMs: replay.durationMs,
    mode,
    autoplay: true,
    loopPauseMs: replay.loopPauseMs,
    resetKey: goal.goal_id,
  });
  const { T } = timeline;
  const markerId = useId().replace(/:/g, "");
  const shotIdx = goalShotIndex(goal.chain);
  const ball = ballPosition(goal.chain, schedule, T, goal.shot_end);
  const fade = freezeOpacity(T, schedule.chainEnd);
  const current = goal.chain[Math.max(0, activeStep(schedule, T))];
  const scored = shotIdx >= 0 && stepProgress(schedule.windows[shotIdx]!, T) >= 1;

  return (
    <figure className={`replay replay-${size}`} data-testid={`replay-${size}`} data-t={T.toFixed(3)}>
      <svg
        viewBox="-3 -3 127 86"
        role="img"
        aria-label={`Replay of ${goal.scorer}'s goal: ${goal.chain.length} events`}
      >
        <defs>
          <marker id={`arrow-${markerId}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="replay-arrowhead" />
          </marker>
        </defs>
        <rect x={-3} y={-3} width={127} height={86} className="pitch-grass" />
        <PitchMarkings />

        <g className="replay-freeze" style={{ opacity: fade }}>
          {players.map((p, i) => (
            <circle
              key={i}
              cx={p.x}
              cy={p.y}
              r={p.actor ? 1.6 : 1.2}
              className={[
                "freeze-player",
                p.teammate ? "freeze-team" : "freeze-opponent",
                p.keeper ? "freeze-keeper" : "",
                p.actor ? "freeze-actor" : "",
              ].join(" ")}
            >
              {p.player ? <title>{p.player}</title> : null}
            </circle>
          ))}
        </g>

        <g className="replay-chain">
          {goal.chain.map((s, i) => {
            const w = schedule.windows[i];
            if (!w || T < w.start) return null;
            const p = easeInOut(stepProgress(w, T));
            const from = { x: s.x0, y: s.y0 };
            const to = lerp(from, stepEnd(goal.chain, i, goal.shot_end), p);
            if (s.type === "Dribble") {
              const r = 1.8 * p;
              return (
                <path
                  key={i}
                  d={`M ${s.x0} ${s.y0 - r} L ${s.x0 + r} ${s.y0} L ${s.x0} ${s.y0 + r} L ${s.x0 - r} ${s.y0} Z`}
                  className="step step-dribble"
                />
              );
            }
            const isGoalShot = s.type === "Shot" && i === shotIdx;
            const cls =
              s.type === "Pass"
                ? `step step-pass${s.cross ? " step-cross" : ""}${s.through_ball ? " step-through" : ""}`
                : s.type === "Carry"
                  ? "step step-carry"
                  : isGoalShot
                    ? "step step-shot"
                    : "step step-attempt";
            return (
              <line
                key={i}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                className={cls}
                markerEnd={isGoalShot && p > 0.05 ? `url(#arrow-${markerId})` : undefined}
              />
            );
          })}
        </g>

        {scored ? <rect x={120} y={36} width={2} height={8} className="pitch-goal-flash" /> : null}
        {ball && fade < 1 ? <circle cx={ball.x} cy={ball.y} r={1.1} className="replay-ball" /> : null}
      </svg>

      {controls ? (
        <figcaption className="replay-controls">
          <button
            type="button"
            className="replay-play"
            onClick={timeline.toggle}
            aria-label={timeline.playing ? "Pause replay" : "Play replay"}
            data-testid="replay-toggle"
          >
            {timeline.playing ? <PauseIcon /> : <PlayFilledIcon />}
          </button>
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(T * 1000)}
            onChange={(e) => timeline.seek(Number(e.currentTarget.value) / 1000)}
            aria-label="Scrub replay"
            data-testid="replay-scrub"
          />
          <span className="replay-step-label">
            {current ? `${STEP_LABEL[current.type]}${current.player ? ` · ${current.player}` : ""}` : ""}
          </span>
        </figcaption>
      ) : null}
    </figure>
  );
}

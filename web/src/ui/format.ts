/**
 * Display helpers shared by the hover card, the side panel and the result lists.
 */
import type { InitialBundle } from "../bundle/loader";

export interface CardSummary {
  row: number;
  player: string;
  assister: string | null;
  team: string;
  opponent: string;
  competition: string;
  season: string;
  stage: string;
  minute: number;
  xg: number;
  technique: string;
  bodyPart: string;
  playPattern: string;
  isPenalty: boolean;
}

/** The hover card renders from meta.json alone, before the goal's shard arrives. */
export function summarize(bundle: InitialBundle, row: number): CardSummary {
  const { goals, vocab } = bundle.meta;
  const a = goals.assister[row]!;
  return {
    row,
    player: vocab.player[goals.player[row]!] ?? "?",
    assister: a >= 0 ? (vocab.player[a] ?? null) : null,
    team: vocab.team[goals.team[row]!] ?? "?",
    opponent: vocab.team[goals.opponent[row]!] ?? "?",
    competition: vocab.competition[goals.competition[row]!] ?? "?",
    season: vocab.season[goals.season[row]!] ?? "?",
    stage: vocab.stage[goals.stage[row]!] ?? "?",
    minute: goals.minute[row]!,
    xg: goals.xg[row]!,
    technique: vocab.technique[goals.technique[row]!] ?? "?",
    bodyPart: vocab.body_part[goals.body_part[row]!] ?? "?",
    playPattern: vocab.play_pattern[goals.play_pattern[row]!] ?? "?",
    isPenalty: goals.is_penalty[row]!,
  };
}

export function formatXg(xg: number): string {
  return xg < 0.01 ? "<0.01" : xg.toFixed(2);
}

export function formatMinute(minute: number): string {
  return `${minute}'`;
}

export function formatScore([a, b]: readonly [number, number]): string {
  return `${a}–${b}`;
}

export function humanize(s: string): string {
  return s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * Type-ahead suggestions: players, teams, competitions and constellations
 * whose name has a word starting with what is being typed.
 *
 * The chip parser only recognizes full names ("Lionel Andrés Messi
 * Cuccittini"), so suggestions are how a visitor typing "messi" reaches the
 * name. The fragment is the end of the query: the longest run of trailing words
 * (up to four) whose words each start a word of some name, in order, so
 * "volley by lionel me" completes the name and keeps "volley by".
 *
 * A player alias just before the word being typed ("messi fr") is offered too,
 * so the visitor sees which player the short name stands for; that suggestion
 * replaces only the alias and keeps the rest of the query.
 */
import type { Constellation } from "../bundle/types";
import { fold, type ChipIndex } from "./matcher";

export type SuggestionKind = "player" | "team" | "competition" | "constellation";

export interface Suggestion {
  kind: SuggestionKind;
  text: string;
  /** Goals with this name (or in this constellation). */
  count: number;
  /** Constellation id, for its colour; null for names. */
  cluster: number | null;
  /** Where the completed fragment starts in the query. */
  from: number;
  /** Where it ends; the query's length for the fragment being typed. */
  to: number;
}

interface Entry {
  kind: SuggestionKind;
  text: string;
  folded: string;
  words: string[];
  count: number;
  cluster: number | null;
}

export interface SuggestIndex {
  entries: readonly Entry[];
  aliases: ReadonlyMap<string, Entry>;
}

const MAX_FRAGMENT_WORDS = 4;
const MIN_FRAGMENT = 2;

export function indexSuggestions(chips: ChipIndex, constellations: readonly Constellation[]): SuggestIndex {
  const entries: Entry[] = chips.chips.map((c, i) => ({
    kind: c.field,
    text: c.text,
    folded: chips.folded[i]!,
    words: wordsOf(chips.folded[i]!),
    count: c.count,
    cluster: null,
  }));
  for (const c of constellations) {
    const folded = fold(c.name);
    entries.push({ kind: "constellation", text: c.name, folded, words: wordsOf(folded), count: c.size, cluster: c.id });
  }
  const byChip = new Map(chips.chips.map((c, i) => [c, entries[i]!]));
  const aliases = new Map<string, Entry>();
  for (const a of chips.aliases) {
    const e = byChip.get(a.chip);
    if (e) aliases.set(a.folded, e);
  }
  return { entries, aliases };
}

const WORDS = /[\p{L}\p{N}]+/gu;

function wordsOf(text: string): string[] {
  return text.match(WORDS) ?? [];
}

/** Each fragment word starts a word of the name, in order ("lionel me" fits "Lionel Andrés Messi"). */
function matchesWords(name: readonly string[], fragment: readonly string[]): boolean {
  let j = 0;
  for (const f of fragment) {
    while (j < name.length && !name[j]!.startsWith(f)) j++;
    if (j === name.length) return false;
    j++;
  }
  return true;
}

/** Trailing fragments of the query, longest first, with where each starts. */
function fragments(query: string): { text: string; from: number }[] {
  const out: { text: string; from: number }[] = [];
  const words = [...query.matchAll(/\S+/g)];
  for (let k = Math.min(MAX_FRAGMENT_WORDS, words.length); k >= 1; k--) {
    const from = words[words.length - k]!.index;
    const text = fold(query.slice(from)).trim();
    if (text.length >= MIN_FRAGMENT) out.push({ text, from });
  }
  return out;
}

/** Aliases spelled out by the one or two words just before the word being typed. */
function aliasHits(query: string, index: SuggestIndex): { entry: Entry; from: number; to: number }[] {
  const words = [...query.matchAll(/\S+/g)];
  const last = words.length - 2;
  const out: { entry: Entry; from: number; to: number }[] = [];
  for (let k = 2; k >= 1; k--) {
    if (last - k + 1 < 0) continue;
    const from = words[last - k + 1]!.index;
    const to = words[last]!.index + words[last]![0].length;
    const entry = index.aliases.get(wordsOf(fold(query.slice(from, to))).join(" "));
    if (entry) out.push({ entry, from, to });
  }
  return out;
}

export function suggest(query: string, index: SuggestIndex, limit: number): Suggestion[] {
  if (/\s$/.test(query)) return [];
  const folded = fold(query);
  const out: Suggestion[] = [];
  for (const frag of fragments(query)) {
    const words = wordsOf(frag.text);
    if (words.length === 0) continue;
    const hits = index.entries.filter((e) => matchesWords(e.words, words) && !folded.includes(e.folded));
    if (hits.length === 0) continue;
    for (const e of hits) out.push({ ...pick(e), from: frag.from, to: query.length });
    break;
  }
  // The most goals first: "mes" means Messi before Mesut Özil.
  out.sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
  // A short name already typed is the surest hint, so its player leads the list,
  // unless the fragment being typed completes that same name ("lionel me").
  const named: Suggestion[] = [];
  for (const h of aliasHits(query, index)) {
    const dup = (s: Suggestion): boolean => s.kind === h.entry.kind && s.text === h.entry.text;
    if (folded.includes(h.entry.folded) || named.some(dup) || out.some(dup)) continue;
    named.push({ ...pick(h.entry), from: h.from, to: h.to });
  }
  return [...named, ...out].slice(0, limit);
}

function pick(e: Entry): Omit<Suggestion, "from" | "to"> {
  return { kind: e.kind, text: e.text, count: e.count, cluster: e.cluster };
}

/** The query with the fragment replaced by the suggestion's full name. */
export function applySuggestion(query: string, s: Suggestion): string {
  return `${query.slice(0, s.from)}${s.text}${query.slice(s.to)}`;
}

/**
 * Football words in a query mapped to the bundle's own columns, for results
 * that never wait for the embedding model.
 *
 * "volley", "header", "free kick", "left foot", "counter" and the like name
 * vocab values the goals already carry (technique, body part, play pattern,
 * shot type), and a constellation's name names a cluster. Rules resolve those
 * words against `meta.vocab` at load, so a bundle without a value (the fixture
 * has no headers) simply does not detect the word, and the text stays free text
 * for the semantic ranking. Keywords of different rules must all match (AND);
 * the values of one rule are alternatives (OR).
 */
import type { Constellation, GoalColumns, Vocab } from "../bundle/types";
import { fold } from "./matcher";

export type KeywordField = "technique" | "body_part" | "play_pattern" | "shot_type";

interface KeywordRule {
  label: string;
  /** Lowercase, unaccented word sequences; spaces also match hyphens ("free-kick"). */
  phrases: readonly string[];
  /** Vocab labels per field; labels the bundle does not have are ignored. */
  targets: Partial<Record<KeywordField, readonly string[]>>;
  /** Not a match when the word before is one of these ("top corner" is a placement, not a set piece). */
  notAfter?: readonly string[];
  /** Not a match when the word after is one of these ("penalty box" is an area). */
  notBefore?: readonly string[];
}

const PLACEMENT = ["top", "bottom", "far", "near", "left", "right", "upper", "lower", "opposite", "high", "low", "the"];

export const KEYWORD_RULES: readonly KeywordRule[] = [
  { label: "Half volley", phrases: ["half volley", "half volleys", "half volleyed"], targets: { technique: ["Half Volley"] } },
  { label: "Volley", phrases: ["volley", "volleys", "volleyed"], targets: { technique: ["Volley", "Half Volley"] } },
  { label: "Diving header", phrases: ["diving header", "diving headers"], targets: { technique: ["Diving Header"] } },
  {
    label: "Header",
    phrases: ["header", "headers", "headed", "heading"],
    targets: { body_part: ["Head"], technique: ["Diving Header"] },
  },
  {
    label: "Overhead kick",
    phrases: ["overhead kick", "overhead kicks", "overhead", "bicycle kick", "bicycle kicks", "scissor kick", "scissors kick"],
    targets: { technique: ["Overhead Kick"] },
  },
  { label: "Backheel", phrases: ["backheel", "backheels", "backheeled", "back heel"], targets: { technique: ["Backheel"] } },
  { label: "Lob", phrases: ["lob", "lobs", "lobbed", "chip", "chips", "chipped"], targets: { technique: ["Lob"] } },
  {
    label: "Left foot",
    phrases: ["left foot", "left footed", "left footer", "left peg"],
    targets: { body_part: ["Left Foot"] },
  },
  {
    label: "Right foot",
    phrases: ["right foot", "right footed", "right footer", "right peg"],
    targets: { body_part: ["Right Foot"] },
  },
  {
    label: "Penalty",
    phrases: ["penalty", "penalties", "pen", "pens", "spot kick", "spot kicks"],
    targets: { shot_type: ["Penalty"] },
    notBefore: ["box", "area"],
  },
  { label: "Direct free kick", phrases: ["direct free kick", "direct free kicks"], targets: { shot_type: ["Free Kick"] } },
  {
    label: "Free kick",
    phrases: ["free kick", "free kicks", "freekick", "freekicks"],
    targets: { play_pattern: ["From Free Kick"], shot_type: ["Free Kick"] },
  },
  {
    label: "Corner",
    phrases: ["corner", "corners", "corner kick", "corner kicks"],
    targets: { play_pattern: ["From Corner"], shot_type: ["Corner"] },
    notAfter: PLACEMENT,
    notBefore: ["of"],
  },
  {
    label: "Counter-attack",
    phrases: ["counter attack", "counter attacks", "counterattack", "counterattacks", "counter"],
    targets: { play_pattern: ["From Counter"] },
  },
  { label: "Throw-in", phrases: ["throw in", "throw ins", "long throw"], targets: { play_pattern: ["From Throw In"] } },
  { label: "Goal kick", phrases: ["goal kick", "goal kicks"], targets: { play_pattern: ["From Goal Kick"] } },
  { label: "Kick-off", phrases: ["kick off", "kickoff"], targets: { play_pattern: ["From Kick Off"] } },
  { label: "Open play", phrases: ["open play"], targets: { shot_type: ["Open Play"] } },
];

/** A detected keyword: rows match it if any of its field values, or its cluster, matches. */
export interface Keyword {
  /** Stable identity: `rule:<label>` or `constellation:<id>`. */
  key: string;
  label: string;
  kind: "keyword" | "constellation";
  /** The words as typed, so the pill can remove them from the query. */
  match: string;
  fields: Partial<Record<KeywordField, readonly number[]>>;
  /** Constellation id, for a constellation name. */
  cluster: number | null;
}

interface Phrase {
  key: string;
  label: string;
  kind: Keyword["kind"];
  pattern: RegExp;
  fields: Keyword["fields"];
  cluster: number | null;
  notAfter: ReadonlySet<string>;
  notBefore: ReadonlySet<string>;
  length: number;
}

export interface KeywordIndex {
  phrases: readonly Phrase[];
}

const EMPTY: ReadonlySet<string> = new Set();

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-word pattern over folded text; a space in the phrase matches spaces or hyphens. */
function phrasePattern(phrase: string): RegExp {
  const body = phrase.split(/\s+/).map(escapeRegExp).join("[\\s-]+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "gu");
}

/** Resolve the rules against this bundle's vocab and add the constellation names. */
export function indexKeywords(vocab: Vocab, constellations: readonly Constellation[]): KeywordIndex {
  const phrases: Phrase[] = [];
  for (const rule of KEYWORD_RULES) {
    const fields: Partial<Record<KeywordField, number[]>> = {};
    for (const [field, labels] of Object.entries(rule.targets) as [KeywordField, readonly string[]][]) {
      const values = labels.map((l) => vocab[field].indexOf(l)).filter((i) => i >= 0);
      if (values.length > 0) fields[field] = values;
    }
    if (Object.keys(fields).length === 0) continue;
    for (const p of rule.phrases) {
      phrases.push({
        key: `rule:${rule.label}`,
        label: rule.label,
        kind: "keyword",
        pattern: phrasePattern(p),
        fields,
        cluster: null,
        notAfter: rule.notAfter ? new Set(rule.notAfter) : EMPTY,
        notBefore: rule.notBefore ? new Set(rule.notBefore) : EMPTY,
        length: p.length,
      });
    }
  }
  for (const c of constellations) {
    const name = fold(c.name).trim();
    if (!name) continue;
    phrases.push({
      key: `constellation:${c.id}`,
      label: c.name,
      kind: "constellation",
      pattern: phrasePattern(name),
      fields: {},
      cluster: c.id,
      notAfter: EMPTY,
      notBefore: EMPTY,
      length: name.length,
    });
  }
  // Longest first, so "half volley" wins over "volley" and a constellation name
  // ("Corner Headers") over the words inside it.
  phrases.sort((a, b) => b.length - a.length);
  return { phrases };
}

function wordBefore(text: string, at: number): string {
  const m = /([\p{L}\p{N}]+)[^\p{L}\p{N}]*$/u.exec(text.slice(0, at));
  return m ? m[1]! : "";
}

function wordAfter(text: string, end: number): string {
  const m = /^[^\p{L}\p{N}]*([\p{L}\p{N}]+)/u.exec(text.slice(end));
  return m ? m[1]! : "";
}

export interface KeywordMatch {
  keywords: Keyword[];
  /** The text with every keyword span removed and whitespace collapsed. */
  rest: string;
}

/** Find keywords and constellation names in free text (chip names already removed). */
export function detectKeywords(text: string, index: KeywordIndex): KeywordMatch {
  let haystack = fold(text);
  // fold keeps the length, so spans found in the folded text cut the original.
  const context = haystack;
  let rest = text;
  const found = new Map<string, Keyword & { at: number }>();
  for (const p of index.phrases) {
    for (const m of haystack.matchAll(p.pattern)) {
      const at = m.index;
      const end = at + m[0].length;
      if (p.notAfter.has(wordBefore(context, at)) || p.notBefore.has(wordAfter(context, end))) continue;
      if (!found.has(p.key)) {
        found.set(p.key, {
          key: p.key,
          label: p.label,
          kind: p.kind,
          match: text.slice(at, end),
          fields: p.fields,
          cluster: p.cluster,
          at,
        });
      }
      const blank = " ".repeat(end - at);
      haystack = haystack.slice(0, at) + blank + haystack.slice(end);
      rest = rest.slice(0, at) + blank + rest.slice(end);
    }
  }
  // In the order they were typed, for the pills.
  const keywords = [...found.values()].sort((a, b) => a.at - b.at).map(({ at: _at, ...k }) => k);
  return { keywords, rest: rest.replace(/\s+/g, " ").trim() };
}

function rowMatchesKeyword(goals: GoalColumns, cluster: ArrayLike<number>, k: Keyword, row: number): boolean {
  if (k.cluster !== null && cluster[row] === k.cluster) return true;
  for (const [field, values] of Object.entries(k.fields) as [KeywordField, readonly number[]][]) {
    if (values.includes(goals[field][row]!)) return true;
  }
  return false;
}

/** `allowed` narrowed to the rows matching every keyword. */
export function keywordMask(
  goals: GoalColumns,
  cluster: ArrayLike<number>,
  allowed: Uint8Array,
  keywords: readonly Keyword[],
): Uint8Array {
  const out = new Uint8Array(allowed.length);
  for (let i = 0; i < allowed.length; i++) {
    out[i] = allowed[i] && keywords.every((k) => rowMatchesKeyword(goals, cluster, k, i)) ? 1 : 0;
  }
  return out;
}

/** Words that say nothing on their own once names and keywords are gone ("a header from a corner"). */
export const FILLER: ReadonlySet<string> = new Set([
  "a", "an", "the", "by", "for", "from", "in", "into", "on", "to", "of", "and", "or", "with", "at", "vs", "v", "against",
  "goal", "goals", "shot", "shots", "scored", "score", "scoring", "finish", "finishes",
]);

/** Whether text is left for the semantic ranking after the keywords were taken out. */
export function hasFreeText(rest: string): boolean {
  return fold(rest)
    .split(/[^\p{L}\p{N}]+/u)
    .some((w) => w.length > 0 && !FILLER.has(w));
}

/** Remove the first case- and accent-insensitive occurrence of `part` from `query`. */
export function removeFromQuery(query: string, part: string): string {
  const at = fold(query).indexOf(fold(part));
  if (at < 0 || !part) return query;
  return `${query.slice(0, at)} ${query.slice(at + part.length)}`.replace(/\s+/g, " ").trim();
}

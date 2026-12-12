/**
 * Short names for players, derived in the browser from the full registered
 * names in names.json.
 *
 * Players are listed under their registered names ("Lionel Andrés Messi
 * Cuccittini", "Neymar da Silva Santos Junior"), which nobody types. Every
 * name word ("messi") and every pair of the first word with a later one
 * ("cristiano ronaldo") is a candidate. A candidate becomes an alias only when
 * one player clearly owns it: the most goals among all players whose name
 * holds it, by `SETTINGS.search.alias.dominance` over the runner-up and at
 * least `minGoals`. "ronaldo" is shared by Cristiano Ronaldo (71) and Ronaldo
 * de Assis Moreira (55), so it names neither, while "cristiano ronaldo" does.
 *
 * Words that already mean something in a query never become aliases: keyword
 * phrases ("volley", "corner"), constellation names, team and competition
 * names and their words ("villa"), and a short list of common words that would
 * otherwise turn free text into a player filter.
 */
import type { Chip, Constellation } from "../bundle/types";
import { FILLER, KEYWORD_RULES } from "./keywords";
import { fold } from "./matcher";

export interface Alias {
  /** Lowercase, unaccented words separated by single spaces. */
  folded: string;
  chip: Chip;
}

export interface AliasSettings {
  minLength: number;
  dominance: number;
  minGoals: number;
}

/** Name particles and suffixes: never an alias, nor the second word of a pair. */
const PARTICLES: ReadonlySet<string> = new Set([
  "de", "da", "dos", "das", "do", "del", "della", "van", "von", "der", "den", "le", "la", "di", "du", "bin", "al", "el",
  "jr", "junior", "filho", "neto",
]);

/**
 * Common English and football words that are also surnames somewhere in the
 * data ("Long", "Young", "Walker"); as aliases they would hijack free text.
 */
const COMMON: ReadonlySet<string> = new Set([
  "about", "after", "angle", "area", "back", "ball", "best", "big", "black", "blind", "block", "bottom", "box", "brown",
  "brunt", "cook", "cross", "curl", "curler", "curling", "deep", "dribble", "early", "edge", "ever", "fall", "fast", "final",
  "first", "foot", "free", "gold", "good", "great", "green", "hard", "high", "home", "kick", "king", "last", "late", "left",
  "line", "long", "lucky", "march", "mark", "match", "moral", "near", "noble", "pied", "post", "power", "quick", "range",
  "rebound", "right", "rose", "said", "save", "side", "silver", "solo", "south", "strike", "success", "tap", "white", "will",
  "winner", "wonder", "young",
]);

const WORDS = /[\p{L}\p{N}]+/gu;
const MIN_PAIR_WORD = 3;

function wordsOf(text: string): string[] {
  return fold(text).match(WORDS) ?? [];
}

/** Phrases and words an alias must never take: they already mean something in a query. */
function reserved(chips: readonly Chip[], constellations: readonly Constellation[]): {
  phrases: Set<string>;
  words: Set<string>;
} {
  const phrases = new Set<string>();
  const words = new Set<string>([...COMMON, ...FILLER, ...PARTICLES]);
  const add = (text: string): void => {
    const w = wordsOf(text);
    phrases.add(w.join(" "));
    for (const x of w) words.add(x);
  };
  for (const rule of KEYWORD_RULES) {
    for (const p of rule.phrases) add(p);
    for (const x of [...(rule.notAfter ?? []), ...(rule.notBefore ?? [])]) words.add(x);
  }
  for (const c of constellations) add(c.name);
  for (const c of chips) {
    if (c.field !== "player") add(c.text);
  }
  return { phrases, words };
}

/** Candidate aliases of one player name, each once. */
export function candidates(text: string, minLength: number): string[] {
  const words = wordsOf(text);
  const out = new Set<string>();
  for (const w of words) {
    if (w.length >= minLength && !PARTICLES.has(w)) out.add(w);
  }
  const first = words[0];
  if (first !== undefined && !PARTICLES.has(first)) {
    for (const w of words.slice(1)) {
      // Fragments of an apostrophe ("Eto''o" gives "eto" and "o") are not names.
      if (w.length >= MIN_PAIR_WORD && !PARTICLES.has(w) && w !== first) out.add(`${first} ${w}`);
    }
  }
  return [...out];
}

/** Aliases for the player chips, longest first, so a pair wins over its words. */
export function deriveAliases(
  chips: readonly Chip[],
  constellations: readonly Constellation[],
  settings: AliasSettings,
): Alias[] {
  const { phrases, words } = reserved(chips, constellations);
  const full = new Set(chips.map((c) => wordsOf(c.text).join(" ")));
  // Given names, by the players who go by them first ("andres" for Andrés Iniesta).
  const givenBy = new Map<string, Chip[]>();
  for (const c of chips) {
    const first = c.field === "player" ? wordsOf(c.text)[0] : undefined;
    if (first !== undefined) givenBy.set(first, [...(givenBy.get(first) ?? []), c]);
  }
  // Every player whose name holds a candidate, so the leader is weighed against all of them.
  const holders = new Map<string, Chip[]>();
  for (const c of chips) {
    if (c.field !== "player") continue;
    for (const a of candidates(c.text, settings.minLength)) {
      const list = holders.get(a);
      if (list) list.push(c);
      else holders.set(a, [c]);
    }
  }
  const out: Alias[] = [];
  for (const [folded, list] of holders) {
    // A full name is matched as a chip already; a pair must not hide a keyword ("free kick").
    if (full.has(folded) || phrases.has(folded)) continue;
    if (!folded.includes(" ") && words.has(folded)) continue;
    const sorted = [...list].sort((a, b) => b.count - a.count);
    const leader = sorted[0]!;
    const runnerUp = sorted[1]?.count ?? 0;
    if (leader.count < settings.minGoals || leader.count < settings.dominance * runnerUp) continue;
    // A middle name of the leader that a scoring player goes by first points at that
    // player for whoever types it: "andres" is Iniesta, not Lionel Andrés Messi.
    const given = givenBy.get(folded) ?? [];
    const sharedGiven = given.some((c) => c !== leader && c.count >= settings.minGoals);
    if (!folded.includes(" ") && sharedGiven && wordsOf(leader.text)[0] !== folded) continue;
    out.push({ folded, chip: leader });
  }
  out.sort((a, b) => b.folded.length - a.folded.length || a.folded.localeCompare(b.folded));
  return out;
}

/**
 * Rule-based query parser: exact competition, team and player names become chips.
 *
 * names.json lists chips longest text first, so a greedy pass takes "Real
 * Madrid Castilla" before "Real Madrid". Matching is case-insensitive on whole
 * words and ignores accents ("Lukas Provod" finds "Lukáš Provod"). What is left
 * of the query after removing the names is embedded for semantic search.
 */
import type { Chip } from "../bundle/types";

export interface ParsedQuery {
  chips: Chip[];
  /** Query text with chip names removed and whitespace collapsed. */
  remainder: string;
}

/** Lowercase and strip accents per character, keeping the string's length so spans map back. */
export function fold(text: string): string {
  let out = "";
  for (const ch of text) {
    const folded = ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    out += folded.length === ch.length ? folded : ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch;
  }
  return out;
}

const WORD = /[\p{L}\p{N}]/u;

function isBoundary(text: string, index: number): boolean {
  const ch = text[index];
  return ch === undefined || !WORD.test(ch);
}

/** Leftover connector words that carry no meaning once the names are gone. */
const STOP_REMAINDER = new Set(["by", "for", "from", "in", "and", "of", "the", "vs", "v", "against", "at", "with"]);

export function cleanRemainder(text: string): string {
  const words = text
    .replace(/[,;:!?()"]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (words.every((w) => STOP_REMAINDER.has(w.toLowerCase()))) return "";
  return words.join(" ");
}

/** Pre-fold chip texts once; the full data has ~7k chips. */
export interface ChipIndex {
  chips: readonly Chip[];
  folded: readonly string[];
}

export function indexChips(chips: readonly Chip[]): ChipIndex {
  return { chips, folded: chips.map((c) => fold(c.text)) };
}

export function parseQuery(query: string, index: ChipIndex): ParsedQuery {
  let text = query;
  let haystack = fold(query);
  const found: Chip[] = [];
  const seen = new Set<string>();
  for (let c = 0; c < index.chips.length; c++) {
    const needle = index.folded[c]!;
    if (needle.length === 0 || needle.length > haystack.length) continue;
    let from = 0;
    for (;;) {
      const at = haystack.indexOf(needle, from);
      if (at < 0) break;
      const end = at + needle.length;
      if (isBoundary(haystack, at - 1) && isBoundary(haystack, end)) {
        const chip = index.chips[c]!;
        const key = `${chip.field}:${chip.value}`;
        if (!seen.has(key)) {
          seen.add(key);
          found.push(chip);
        }
        // Blank the span in both strings so shorter names cannot match inside it.
        const blank = " ".repeat(needle.length);
        text = text.slice(0, at) + blank + text.slice(end);
        haystack = haystack.slice(0, at) + blank + haystack.slice(end);
      }
      from = end;
    }
  }
  return { chips: found, remainder: cleanRemainder(text) };
}

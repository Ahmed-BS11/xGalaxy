/**
 * One search, in two passes: instant results from names and keywords, then an
 * optional re-ranking by meaning.
 *
 * The instant pass needs only meta.json: chips and keywords narrow the rows
 * that pass the filters, sorted by xG ascending (least likely first). Free text
 * left over after names and keywords asks for the semantic pass, which ranks
 * the keyword rows (or every allowed row when no keyword matched) by cosine
 * against the embedded query.
 */
import type { InitialBundle } from "../bundle/loader";
import type { Chip } from "../bundle/types";
import { allowedMask, type Filters } from "../state/filters";
import { detectKeywords, hasFreeText, keywordMask, type Keyword, type KeywordIndex } from "./keywords";
import { parseQuery, type ChipIndex } from "./matcher";
import { cosineSearch, sortByXgAscending } from "./rank";
import type { Semantic } from "./semantic";

export interface InstantResult {
  chips: Chip[];
  keywords: Keyword[];
  /** Text after the names: what the semantic pass embeds (keyword words included, they carry meaning). */
  remainder: string;
  /** Rows by xG ascending; empty when only free text was typed. */
  rows: number[];
  /** Whether free text asks for the semantic pass. */
  refine: boolean;
  /** Rows the semantic pass ranks. */
  pool: Uint8Array;
}

export function instantSearch(
  bundle: InitialBundle,
  filters: Filters,
  chipIndex: ChipIndex,
  keywordIndex: KeywordIndex,
  query: string,
): InstantResult {
  const { chips, remainder } = parseQuery(query, chipIndex);
  const { keywords, rest } = detectKeywords(remainder, keywordIndex);
  const allowed = allowedMask(bundle.meta.goals, bundle.manifest.n_goals, filters, chips);
  const matched = keywords.length > 0 ? keywordMask(bundle.meta.goals, bundle.cluster, allowed, keywords) : allowed;
  const refine = hasFreeText(rest);
  // Free text alone matches nothing instantly: listing every goal by xG would not answer it.
  const instant = keywords.length > 0 || chips.length > 0 || !refine;
  const rows = instant ? sortByXgAscending(bundle.meta.goals.xg, matched) : [];
  // Keyword words the bundle could not match exactly still steer the embedding,
  // but an empty keyword set must not empty the semantic pass too.
  const pool = keywords.length > 0 && rows.length > 0 ? matched : allowed;
  return { chips, keywords, remainder, rows, refine, pool };
}

export async function semanticRank(
  semantic: Semantic,
  text: string,
  pool: Uint8Array,
  k: number,
): Promise<{ rows: number[]; scores: number[] }> {
  const vec = await semantic.embedder.embed(text);
  const top = cosineSearch(semantic.index, vec, pool, k);
  return { rows: top.map((t) => t.row), scores: top.map((t) => t.score) };
}

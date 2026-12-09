/**
 * Ranking over the int8 search vectors, restricted to rows that pass the filters.
 *
 * cosine(u, row j) ~= scales[j] * dot(u, q_j) for a unit-norm query u (see
 * docs/bundle_contract.md), so dequantizing is one multiply per row, not per value.
 */
import type { SearchIndex } from "../bundle/loader";

export interface Scored {
  row: number;
  score: number;
}

export function cosineSearch(
  index: SearchIndex,
  query: Float32Array,
  allowed: Uint8Array | null,
  k: number,
): Scored[] {
  const { dim, n, vectors, scales, rows } = index;
  if (query.length !== dim) throw new Error(`query has ${query.length} dims, index has ${dim}`);
  const out: Scored[] = [];
  for (let j = 0; j < n; j++) {
    const row = rows[j]!;
    if (allowed && !allowed[row]) continue;
    let dot = 0;
    const off = j * dim;
    for (let d = 0; d < dim; d++) dot += query[d]! * vectors[off + d]!;
    out.push({ row, score: dot * scales[j]! });
  }
  out.sort((a, b) => b.score - a.score || a.row - b.row);
  return out.slice(0, k);
}

/** With no text left after the chips, show the least likely goals first. */
export function sortByXgAscending(xg: readonly number[], allowed: Uint8Array): number[] {
  const rows: number[] = [];
  for (let i = 0; i < allowed.length; i++) if (allowed[i]) rows.push(i);
  return rows.sort((a, b) => xg[a]! - xg[b]! || a - b);
}

/** Dequantize one stored vector (used by tests and the e2e stub to build a known query). */
export function dequantize(index: SearchIndex, j: number): Float32Array {
  const out = new Float32Array(index.dim);
  const s = index.scales[j]!;
  for (let d = 0; d < index.dim; d++) out[d] = index.vectors[j * index.dim + d]! * s;
  return out;
}

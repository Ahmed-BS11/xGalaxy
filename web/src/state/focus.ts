/**
 * Which stars the camera flies to when a technique is picked.
 *
 * A technique's goals usually gather in one constellation (half volleys,
 * lobs, overhead kicks) with a few strays elsewhere; framing every one of them
 * would back the camera out to most of the sky. When one constellation holds a
 * clear share of the lit goals, only its goals are framed, so the camera ends
 * up beside that cluster; otherwise (a technique spread over the whole sky)
 * the whole set is framed as a search result would be.
 */
import { NOISE_CLUSTER } from "../bundle/types";

/** Row indices whose mask entry is set. */
export function maskRows(mask: Uint8Array): number[] {
  const rows: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) rows.push(i);
  return rows;
}

/**
 * The rows of the constellation holding the most of `rows`, when it holds at
 * least `minShare` of them; otherwise `rows` unchanged. Field stars (no
 * constellation) never count as a cluster.
 */
export function focusRows(rows: readonly number[], cluster: Uint16Array, minShare: number): number[] {
  const counts = new Map<number, number>();
  let best = -1;
  let bestCount = 0;
  for (const r of rows) {
    const c = cluster[r]!;
    if (c === NOISE_CLUSTER) continue;
    const n = (counts.get(c) ?? 0) + 1;
    counts.set(c, n);
    if (n > bestCount) {
      best = c;
      bestCount = n;
    }
  }
  if (best < 0 || bestCount < minShare * rows.length) return [...rows];
  return rows.filter((r) => cluster[r] === best);
}

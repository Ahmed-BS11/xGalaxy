/**
 * Natural-language search over the goals.
 *
 * On first focus the embedding model and the int8 search vectors start loading
 * (both lazy; neither counts toward the initial load). A query is split into
 * name chips and free text; the text is embedded and ranked by cosine against
 * the vectors of the rows that pass the filters and chips. With no text left,
 * results are those rows by xG ascending, the least likely goals first.
 */
import { useMemo, useRef, useState, type FormEvent } from "react";
import type { InitialBundle } from "../bundle/loader";
import { indexChips, parseQuery } from "../search/matcher";
import { cosineSearch, sortByXgAscending } from "../search/rank";
import { loadEmbedder, type Embedder } from "../search/embedder";
import { SETTINGS } from "../settings";
import { allowedMask } from "../state/filters";
import { useApp } from "../state/store";
import { clusterCss } from "../scene/colors";
import { formatXg, summarize } from "./format";

const RESULTS_SHOWN = 30;

export function SearchBar({ bundle }: { bundle: InitialBundle }) {
  const client = useApp((s) => s.client);
  const search = useApp((s) => s.search);
  const filters = useApp((s) => s.filters);
  const patch = useApp((s) => s.patchSearch);
  const clear = useApp((s) => s.clearSearch);
  const select = useApp((s) => s.select);
  const frame = useApp((s) => s.frame);
  const chipIndex = useMemo(() => indexChips(bundle.names.chips), [bundle]);
  const [text, setText] = useState("");
  const embedder = useRef<Promise<Embedder> | null>(null);

  const warmUp = (): Promise<Embedder> => {
    if (!embedder.current && client) {
      patch({ status: "loading", progress: 0, message: "Loading the search model…" });
      const model = loadEmbedder((p) => patch({ progress: p.fraction }));
      const p = Promise.all([model, client.search()]).then(([m]) => {
        if (useApp.getState().search.status === "loading") patch({ status: "ready", progress: 1, message: "" });
        return m;
      });
      p.catch((e: unknown) => {
        embedder.current = null;
        patch({ status: "error", message: `Search unavailable: ${String(e)}` });
      });
      embedder.current = p;
    }
    return embedder.current ?? Promise.reject(new Error("bundle not loaded"));
  };

  const run = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!client) return;
    const query = text.trim();
    if (!query) {
      clear();
      return;
    }
    const { chips, remainder } = parseQuery(query, chipIndex);
    const n = bundle.manifest.n_goals;
    const allowed = allowedMask(bundle.meta.goals, n, filters, chips);
    patch({ query, chips, remainder, status: "searching", message: "" });
    try {
      let results: number[];
      let scores: number[] | null = null;
      if (!remainder) {
        results = sortByXgAscending(bundle.meta.goals.xg, allowed);
      } else {
        const [model, index] = await Promise.all([warmUp(), client.search()]);
        const vec = await model.embed(remainder);
        const top = cosineSearch(index, vec, allowed, SETTINGS.search.topK);
        results = top.map((t) => t.row);
        scores = top.map((t) => t.score);
      }
      patch({ status: "ready", results, scores });
      if (results.length > 0) frame(results.slice(0, SETTINGS.search.topK));
    } catch (err) {
      patch({ status: "error", message: `Search failed: ${String(err)}` });
    }
  };

  const busy = search.status === "loading" || search.status === "searching";
  return (
    <div className="search">
      <form onSubmit={run} role="search">
        <input
          type="search"
          value={text}
          placeholder="Search goals: “volley from outside the box”, a player, a team…"
          onFocus={() => void warmUp().catch(() => undefined)}
          onChange={(e) => setText(e.currentTarget.value)}
          aria-label="Search goals"
          data-testid="search-input"
        />
        {search.results !== null ? (
          <button
            type="button"
            className="icon-button"
            onClick={() => {
              setText("");
              clear();
            }}
            aria-label="Clear search"
          >
            ✕
          </button>
        ) : null}
      </form>
      {search.status === "loading" ? (
        <div className="search-progress" role="progressbar" aria-valuenow={Math.round(search.progress * 100)} aria-valuemin={0} aria-valuemax={100} data-testid="search-progress">
          <div style={{ width: `${Math.max(3, search.progress * 100)}%` }} />
          <span>{search.message} {Math.round(search.progress * 100)}%</span>
        </div>
      ) : null}
      {search.status === "error" ? <p className="error">{search.message}</p> : null}
      {search.results !== null && !busy ? (
        <div className="search-results" data-testid="search-results">
          <div className="search-summary">
            {search.chips.map((c) => (
              <span key={`${c.field}:${c.value}`} className="chip" data-testid="search-chip">
                {c.field}: {c.text}
              </span>
            ))}
            <span className="muted">
              {search.results.length.toLocaleString()} {search.results.length === 1 ? "goal" : "goals"}
              {search.remainder ? ` for “${search.remainder}”` : " · least likely first"}
            </span>
          </div>
          <ol>
            {search.results.slice(0, RESULTS_SHOWN).map((r, i) => {
              const s = summarize(bundle, r);
              return (
                <li key={r}>
                  <button type="button" onClick={() => select(r)} data-testid="search-result">
                    <span className="dot" style={{ background: clusterCss(bundle.cluster[r]!) }} />
                    <span className="n-player">{s.player}</span>
                    <span className="n-meta muted">
                      {s.team} v {s.opponent} · {s.competition} {s.season} · xG {formatXg(s.xg)}
                      {search.scores ? ` · ${(search.scores[i] ?? 0).toFixed(2)}` : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

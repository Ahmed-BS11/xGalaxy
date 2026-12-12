/**
 * Search, as a command palette at the top of the sky.
 *
 * Results never wait for the embedding model: names (chips), football words
 * and constellation names (keywords) narrow the goals at once, least likely
 * first. When free text is left, the semantic ranking replaces those results
 * in place as soon as the model is ready (it loads in the background), with
 * only a small "refining" mark meanwhile; if it cannot load, the instant
 * results simply stay. The dropdown offers example queries and the
 * constellations when empty, and names to complete while typing.
 *
 * `/` or Ctrl/Cmd+K focuses the input; Escape closes the list, then the
 * results, then leaves the input. Picking a goal (from the results or the sky)
 * folds the results away so they do not sit beside the side panel; focusing the
 * input brings them back. Flight keys are ignored while typing (CameraRig
 * checks the target).
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { InitialBundle } from "../bundle/loader";
import type { Chip } from "../bundle/types";
import { indexKeywords, removeFromQuery } from "../search/keywords";
import { deriveAliases } from "../search/aliases";
import { chipMatch, indexChips } from "../search/matcher";
import { instantSearch, semanticRank } from "../search/query";
import { loadSemantic } from "../search/semantic";
import { applySuggestion, indexSuggestions, suggest, type Suggestion, type SuggestionKind } from "../search/suggest";
import { clusterCss } from "../scene/colors";
import { SETTINGS } from "../settings";
import { useClips } from "../state/clips";
import { useApp } from "../state/store";
import { formatXg, summarize } from "./format";
import { CloseIcon, PlayIcon, ReturnIcon, SearchIcon } from "./icons";

const EXAMPLES: readonly string[] = [
  "volley from outside the box",
  "header from a corner",
  "left foot lob",
  "counter attack in the Premier League",
  "penalty",
];

const KIND_LABEL: Record<SuggestionKind, string> = {
  player: "Player",
  team: "Team",
  competition: "Competition",
  constellation: "Constellation",
};

type Option =
  | { kind: "run"; text: string }
  | { kind: "example"; text: string }
  | { kind: "constellation"; text: string; cluster: number; count: number }
  | { kind: "suggestion"; suggestion: Suggestion };

interface Group {
  label: string | null;
  options: Option[];
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function Dot({ cluster }: { cluster: number }) {
  return <span className="dot" style={{ background: clusterCss(cluster) }} aria-hidden="true" />;
}

export function SearchBar({ bundle }: { bundle: InitialBundle }) {
  const client = useApp((s) => s.client);
  const search = useApp((s) => s.search);
  const filters = useApp((s) => s.filters);
  const patch = useApp((s) => s.patchSearch);
  const clear = useApp((s) => s.clearSearch);
  const select = useApp((s) => s.select);
  const selected = useApp((s) => s.selected);
  const frame = useApp((s) => s.frame);
  const clips = useClips((s) => s.clips);
  const chipIndex = useMemo(
    () => indexChips(bundle.names.chips, deriveAliases(bundle.names.chips, bundle.meta.constellations, SETTINGS.search.alias)),
    [bundle],
  );
  const keywordIndex = useMemo(() => indexKeywords(bundle.meta.vocab, bundle.meta.constellations), [bundle]);
  const suggestIndex = useMemo(() => indexSuggestions(chipIndex, bundle.meta.constellations), [chipIndex, bundle]);
  const constellations = useMemo(() => [...bundle.meta.constellations].sort((a, b) => b.size - a.size), [bundle]);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // The results stay in the store while folded away; only their list is hidden.
  const [resultsOpen, setResultsOpen] = useState(true);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const id = useId();
  const listId = `${id}-list`;

  // "/" and Ctrl/Cmd+K jump to the search box from anywhere but another field.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const palette = (e.ctrlKey || e.metaKey) && !e.altKey && k === "k";
      if (!palette && (e.key !== "/" || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey)) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A goal opened by any route (a result, a star, the clips button) folds the results away.
  useEffect(() => {
    if (selected !== null) setResultsOpen(false);
  }, [selected]);

  const run = (query: string): void => {
    const q = query.trim();
    setOpen(false);
    setActive(-1);
    setResultsOpen(true);
    const token = ++seq.current;
    if (!q) {
      clear();
      return;
    }
    const r = instantSearch(bundle, filters, chipIndex, keywordIndex, q);
    const refine = r.refine && client !== null;
    patch({
      query: q,
      chips: r.chips,
      keywords: r.keywords,
      remainder: r.remainder,
      results: r.rows,
      scores: null,
      ranking: "xg",
      refining: refine,
    });
    if (r.rows.length > 0) frame(r.rows.slice(0, SETTINGS.search.topK));
    if (!refine || !client) return;
    loadSemantic(client)
      .then((semantic) => semanticRank(semantic, r.remainder, r.pool, SETTINGS.search.topK))
      .then(({ rows, scores }) => {
        if (seq.current !== token) return;
        patch({ results: rows, scores, ranking: "meaning", refining: false });
        // The camera already moved to the instant results; only fly when there were none.
        if (r.rows.length === 0 && rows.length > 0) frame(rows);
      })
      .catch((err: unknown) => {
        if (seq.current !== token) return;
        console.warn("Semantic ranking failed; keeping the instant results.", err);
        patch({ refining: false });
      });
  };

  const submit = (query: string): void => {
    setText(query);
    run(query);
  };

  const trimmed = text.trim();
  const typing = trimmed !== "" && trimmed !== search.query;
  const groups = useMemo((): Group[] => {
    if (trimmed === "") {
      return [
        { label: "Try", options: EXAMPLES.map((e) => ({ kind: "example", text: e })) },
        {
          label: "Constellations",
          options: constellations.map((c) => ({ kind: "constellation", text: c.name, cluster: c.id, count: c.size })),
        },
      ];
    }
    if (!typing) return [];
    const hits = suggest(text, suggestIndex, SETTINGS.search.maxSuggestions);
    const out: Group[] = [{ label: null, options: [{ kind: "run", text: trimmed }] }];
    if (hits.length > 0) out.push({ label: "Suggestions", options: hits.map((s) => ({ kind: "suggestion", suggestion: s })) });
    return out;
  }, [trimmed, typing, text, constellations, suggestIndex]);
  const flat = groups.flatMap((g) => g.options);
  const expanded = open && flat.length > 0;
  const n = search.results?.length ?? 0;
  const showResults = search.results !== null && resultsOpen && !expanded;

  const choose = (o: Option): void => {
    if (o.kind === "suggestion") submit(applySuggestion(text, o.suggestion));
    else submit(o.text);
  };

  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    const o = expanded && active >= 0 ? flat[active] : undefined;
    if (o) choose(o);
    else run(text);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const n = flat.length;
      if (n === 0) return;
      setActive((a) => (e.key === "ArrowDown" ? (a + 1) % n : a <= 0 ? n - 1 : a - 1));
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (expanded) {
        setOpen(false);
        setActive(-1);
      } else if (showResults) {
        setResultsOpen(false);
      } else {
        input.current?.blur();
      }
    }
  };

  const resetAll = (): void => {
    seq.current++;
    setText("");
    setActive(-1);
    clear();
    input.current?.focus();
  };

  const removePart = (part: string): void => submit(removeFromQuery(search.query, part));
  // A player named by an alias ("messi") is removed by the words typed, not the full name.
  const removeChip = (c: Chip): void => removePart(chipMatch(search.query, c, chipIndex) ?? c.text);

  const optionId = (i: number): string => `${id}-opt-${i}`;
  let index = -1;
  const renderOption = (o: Option): ReactNode => {
    const i = ++index;
    let body: ReactNode;
    if (o.kind === "run") {
      body = (
        <>
          <SearchIcon size={14} />
          <span className="option-main">
            Search for <strong>“{o.text}”</strong>
          </span>
          <kbd className="option-key" aria-hidden="true">
            <ReturnIcon />
          </kbd>
        </>
      );
    } else if (o.kind === "example") {
      body = (
        <>
          <SearchIcon size={14} />
          <span className="option-main">{o.text}</span>
        </>
      );
    } else if (o.kind === "constellation") {
      body = (
        <>
          <Dot cluster={o.cluster} />
          <span className="option-main">{o.text}</span>
          <span className="option-meta">{o.count.toLocaleString()}</span>
        </>
      );
    } else {
      const s = o.suggestion;
      body = (
        <>
          {s.cluster !== null ? <Dot cluster={s.cluster} /> : <span className="option-kind">{KIND_LABEL[s.kind]}</span>}
          <span className="option-main">{s.text}</span>
          <span className="option-meta">
            {s.count.toLocaleString()} {s.count === 1 ? "goal" : "goals"}
          </span>
        </>
      );
    }
    return (
      <div
        key={`${o.kind}:${o.kind === "suggestion" ? `${o.suggestion.kind}:${o.suggestion.text}` : o.text}`}
        id={optionId(i)}
        role="option"
        aria-selected={i === active}
        className={`option ${i === active ? "is-active" : ""}`}
        // Keep focus in the input: the click must not blur it first.
        onMouseDown={(e) => e.preventDefault()}
        onMouseMove={() => i !== active && setActive(i)}
        onClick={() => choose(o)}
        data-testid="search-option"
      >
        {body}
      </div>
    );
  };

  return (
    <div className="search">
      <form onSubmit={onSubmit} role="search" className="search-box">
        <SearchIcon />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Search goals"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          value={text}
          placeholder="Search goals, players, teams…"
          onFocus={() => {
            setOpen(true);
            setResultsOpen(true);
            // On slow connections nothing was prefetched: the model starts loading now, quietly.
            if (client) void loadSemantic(client).catch(() => undefined);
          }}
          // A click on the input that already has focus (after Escape) brings the results back too.
          onMouseDown={() => setResultsOpen(true)}
          onBlur={() => {
            setOpen(false);
            setActive(-1);
          }}
          onChange={(e) => {
            setText(e.currentTarget.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          data-testid="search-input"
        />
        {search.refining ? (
          <span className="search-refining" role="status" data-testid="search-refining">
            <span className="search-refining-dot" aria-hidden="true" />
            refining
          </span>
        ) : null}
        {text || search.results !== null ? (
          <button type="button" className="icon-button" onClick={resetAll} aria-label="Clear search" data-testid="search-clear">
            <CloseIcon />
          </button>
        ) : (
          <kbd className="search-key" aria-hidden="true" title="Press / to search">
            /
          </kbd>
        )}
      </form>
      <div id={listId} role="listbox" aria-label="Search suggestions" className="search-dropdown" hidden={!expanded}>
        {expanded
          ? groups.map((g, gi) => (
              <div key={g.label ?? gi} role="group" aria-labelledby={g.label ? `${id}-g${gi}` : undefined} className="option-group">
                {g.label ? (
                  <div id={`${id}-g${gi}`} className="option-group-label" role="presentation">
                    {g.label}
                  </div>
                ) : null}
                {g.options.map(renderOption)}
              </div>
            ))
          : null}
      </div>
      {showResults ? (
        <section className="search-results" data-testid="search-results" aria-label="Search results">
          <div className="search-summary">
            <span className="search-count" aria-live="polite">
              {search.refining && n === 0 ? (
                "Ranking by meaning…"
              ) : n === 0 ? (
                "No goals match. Try a player, a team, or words like volley, header, penalty."
              ) : (
                <>
                  <strong>{n.toLocaleString()}</strong> {n === 1 ? "goal" : "goals"}
                  <span className="muted">{search.ranking === "meaning" ? " · closest in meaning" : " · least likely first"}</span>
                </>
              )}
            </span>
            {search.chips.length + search.keywords.length > 0 ? (
              <ul className="pills" aria-label="Recognized in the query">
                {search.chips.map((c) => (
                  <li key={`${c.field}:${c.value}`} className="pill" data-testid="search-chip">
                    <span className="pill-kind">{c.field}:</span> {c.text}
                    <button type="button" className="pill-remove" onClick={() => removeChip(c)} aria-label={`Remove ${c.text}`}>
                      <CloseIcon size={11} />
                    </button>
                  </li>
                ))}
                {search.keywords.map((k) => (
                  <li key={k.key} className="pill pill-keyword" data-testid="search-keyword">
                    {k.cluster !== null ? <Dot cluster={k.cluster} /> : null}
                    {k.label}
                    <button type="button" className="pill-remove" onClick={() => removePart(k.match)} aria-label={`Remove ${k.label}`}>
                      <CloseIcon size={11} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {n > 0 ? (
            <ol className="result-list">
              {search.results!.slice(0, SETTINGS.search.resultsShown).map((r) => {
                const s = summarize(bundle, r);
                return (
                  <li key={r}>
                    <button type="button" className="result" onClick={() => {
                        select(r);
                        // Re-opening the goal already open changes nothing in the store.
                        setResultsOpen(false);
                      }} data-testid="search-result">
                      <Dot cluster={bundle.cluster[r]!} />
                      <span className="result-main">
                        <span className="result-player">{s.player}</span>
                        <span className="result-meta">
                          {s.team} v {s.opponent} · {s.competition} {s.season}
                        </span>
                      </span>
                      <span className="result-side">
                        {clips?.has(r) ? (
                          <span className="result-clip" title="Has a video clip" aria-label="Has a video clip" role="img">
                            <PlayIcon />
                          </span>
                        ) : null}
                        <span className="result-xg">xG {formatXg(s.xg)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

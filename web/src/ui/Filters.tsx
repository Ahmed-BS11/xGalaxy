/**
 * Filter controls. Non-matching stars dim to 10% rather than disappearing, so
 * the shape of the sky stays readable while a subset is lit.
 */
import { useMemo, useState } from "react";
import type { InitialBundle } from "../bundle/loader";
import type { Vocab } from "../bundle/types";
import { useAllowed } from "../state/derived";
import { FILTER_FIELDS, hasActiveFilters, type FilterField } from "../state/filters";
import { useApp } from "../state/store";

const LABEL: Record<FilterField, string> = {
  competition: "Competition",
  season: "Season",
  team: "Team",
  player: "Player",
  technique: "Technique",
  play_pattern: "Play pattern",
};

/** Long vocabularies get a type-ahead input instead of a select with thousands of options. */
const TYPEAHEAD: ReadonlySet<FilterField> = new Set(["team", "player"]);

function vocabOf(vocab: Vocab, field: FilterField): string[] {
  return vocab[field];
}

function TypeAhead({ field, values }: { field: FilterField; values: string[] }) {
  const current = useApp((s) => s.filters[field]);
  const setFilter = useApp((s) => s.setFilter);
  const [text, setText] = useState("");
  const index = useMemo(() => new Map(values.map((v, i) => [v.toLowerCase(), i])), [values]);
  const listId = `filter-${field}-options`;
  const shown = current !== undefined ? (values[current] ?? "") : text;
  return (
    <>
      <input
        list={listId}
        value={shown}
        placeholder="Any"
        onChange={(e) => {
          const v = e.currentTarget.value;
          setText(v);
          const i = index.get(v.toLowerCase());
          setFilter(field, i);
        }}
        aria-label={LABEL[field]}
        data-testid={`filter-${field}`}
      />
      <datalist id={listId}>
        {values.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
    </>
  );
}

export function FiltersPanel({ bundle }: { bundle: InitialBundle }) {
  const filters = useApp((s) => s.filters);
  const setFilter = useApp((s) => s.setFilter);
  const clearFilters = useApp((s) => s.clearFilters);
  const allowed = useAllowed();
  const [open, setOpen] = useState(false);
  const count = useMemo(() => (allowed ? allowed.reduce((a, b) => a + b, 0) : 0), [allowed]);
  const active = hasActiveFilters(filters);
  return (
    <section className={`filters ${open ? "open" : ""}`} aria-label="Filters">
      <button type="button" className="filters-toggle" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="filters-toggle">
        Filters{active ? ` · ${count.toLocaleString()} goals` : ""}
      </button>
      {open ? (
        <div className="filters-body">
          {FILTER_FIELDS.map((field) => {
            const values = vocabOf(bundle.meta.vocab, field);
            return (
              <label key={field} className="filter">
                <span>{LABEL[field]}</span>
                {TYPEAHEAD.has(field) ? (
                  <TypeAhead field={field} values={values} />
                ) : (
                  <select
                    value={filters[field] ?? ""}
                    onChange={(e) => setFilter(field, e.currentTarget.value === "" ? undefined : Number(e.currentTarget.value))}
                    data-testid={`filter-${field}`}
                  >
                    <option value="">Any</option>
                    {values.map((v, i) => (
                      <option key={v} value={i}>
                        {v}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            );
          })}
          <div className="filters-foot">
            <span className="muted">{count.toLocaleString()} of {bundle.manifest.n_goals.toLocaleString()} goals</span>
            <button type="button" className="link-button" onClick={clearFilters} disabled={!active}>
              Clear
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

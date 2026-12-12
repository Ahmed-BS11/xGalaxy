/**
 * Filter controls. Non-matching stars dim to 10% rather than disappearing, so
 * the shape of the sky stays readable while a subset is lit.
 *
 * Every field is a searchable combobox except technique, whose handful of
 * values reads faster as a row of choices. Active filters stay visible as
 * removable pills while the panel is collapsed, beside a live goal count.
 */
import { useMemo, useState } from "react";
import type { InitialBundle } from "../bundle/loader";
import { useAllowed } from "../state/derived";
import { FILTER_FIELDS, type FilterField } from "../state/filters";
import { useApp } from "../state/store";
import { Combobox } from "./Combobox";
import { ChevronIcon, CloseIcon, FilterIcon } from "./icons";

const LABEL: Record<FilterField, string> = {
  competition: "Competition",
  season: "Season",
  team: "Team",
  player: "Player",
  technique: "Technique",
  play_pattern: "Play pattern",
};

/** Fields shown as a row of choices rather than a combobox. */
const CHOICE_FIELDS: ReadonlySet<FilterField> = new Set(["technique"]);

function Choices({ field, values }: { field: FilterField; values: readonly string[] }) {
  const current = useApp((s) => s.filters[field]);
  const setFilter = useApp((s) => s.setFilter);
  const choice = (label: string, value: number | undefined) => (
    <button
      key={label}
      type="button"
      role="radio"
      aria-checked={current === value}
      className={`choice ${current === value ? "is-on" : ""}`}
      onClick={() => setFilter(field, value)}
    >
      {label}
    </button>
  );
  return (
    <div className="choices" role="radiogroup" aria-label={LABEL[field]} data-testid={`filter-${field}`}>
      {choice("Any", undefined)}
      {values.map((v, i) => choice(v, i))}
    </div>
  );
}

export function FiltersPanel({ bundle }: { bundle: InitialBundle }) {
  const filters = useApp((s) => s.filters);
  const setFilter = useApp((s) => s.setFilter);
  const clearFilters = useApp((s) => s.clearFilters);
  const allowed = useAllowed();
  const [open, setOpen] = useState(false);
  const count = useMemo(() => (allowed ? allowed.reduce((a, b) => a + b, 0) : 0), [allowed]);
  const activeFields = FILTER_FIELDS.filter((f) => filters[f] !== undefined);
  const total = bundle.manifest.n_goals;
  return (
    <section className={`filters ${open ? "is-open" : ""}`} aria-label="Filters">
      <button
        type="button"
        className="filters-toggle"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="filters-body"
        data-testid="filters-toggle"
      >
        <FilterIcon />
        <span>Filters</span>
        {activeFields.length > 0 ? (
          <>
            <span className="badge" aria-label={`${activeFields.length} active`}>
              {activeFields.length}
            </span>
            <span className="filters-count">{count.toLocaleString()} goals</span>
          </>
        ) : null}
        <span className={`filters-chevron ${open ? "is-up" : ""}`} aria-hidden="true">
          <ChevronIcon />
        </span>
      </button>
      {activeFields.length > 0 ? (
        <ul className="pills filters-pills" aria-label="Active filters">
          {activeFields.map((f) => (
            <li key={f} className="pill">
              <span className="pill-kind">{LABEL[f]}:</span> {bundle.meta.vocab[f][filters[f]!]}
              <button
                type="button"
                className="pill-remove"
                onClick={() => setFilter(f, undefined)}
                aria-label={`Remove the ${LABEL[f].toLowerCase()} filter`}
              >
                <CloseIcon size={11} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {open ? (
        <div className="filters-body" id="filters-body">
          {FILTER_FIELDS.map((field) => {
            const values = bundle.meta.vocab[field];
            return (
              <div key={field} className="filter">
                <span className="filter-label">{LABEL[field]}</span>
                {CHOICE_FIELDS.has(field) ? (
                  <Choices field={field} values={values} />
                ) : (
                  <Combobox
                    label={LABEL[field]}
                    options={values}
                    value={filters[field]}
                    onChange={(v) => setFilter(field, v)}
                    testId={`filter-${field}`}
                  />
                )}
              </div>
            );
          })}
          <div className="filters-foot">
            <span className="muted">{`${count.toLocaleString()} of ${total.toLocaleString()} goals`}</span>
            <button type="button" className="link-button" onClick={clearFilters} disabled={activeFields.length === 0}>
              Reset
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

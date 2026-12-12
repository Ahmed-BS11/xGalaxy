/**
 * Technique picker: a strip of choices under the search bar.
 *
 * Technique has only a handful of values and is the quickest way into the
 * sky ("show me the volleys"), so it sits in plain view rather than inside the
 * filters panel. It sets the same `filters.technique` as every other filter
 * (non-matching stars dim), and picking one flies the camera to its goals the
 * way a search does, framing the constellation that holds most of them (see
 * state/focus.ts). Picking the active one again, or Any, lifts the filter and
 * leaves the camera where it is.
 *
 * Choices are ordered rarest first, so the unusual finishes lead and the
 * catch-all comes last; each shows how many goals it lights under the other
 * filters and the search names. One tab stop: arrows, Home and End move
 * between choices, Enter or Space picks.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { InitialBundle } from "../bundle/loader";
import { SETTINGS } from "../settings";
import { allowedMask, litMask } from "../state/filters";
import { focusRows, maskRows } from "../state/focus";
import { useApp } from "../state/store";

export function TechniqueDock({ bundle }: { bundle: InitialBundle }) {
  const filters = useApp((s) => s.filters);
  const chips = useApp((s) => s.search.chips);
  const panelOpen = useApp((s) => s.selected !== null);
  const setFilter = useApp((s) => s.setFilter);
  const frame = useApp((s) => s.frame);
  const current = filters.technique;
  const values = bundle.meta.vocab.technique;
  const n = bundle.manifest.n_goals;
  const goals = bundle.meta.goals;

  // Goals per technique under every other constraint, so a count says what picking it would light.
  const counts = useMemo(() => {
    const others = { ...filters };
    delete others.technique;
    const mask = allowedMask(goals, n, others, chips);
    const out = new Array<number>(values.length).fill(0);
    for (let i = 0; i < n; i++) if (mask[i]) out[goals.technique[i]!]!++;
    return out;
  }, [goals, n, filters, chips, values.length]);
  const total = useMemo(() => counts.reduce((a, b) => a + b, 0), [counts]);
  const order = useMemo(() => {
    const all = bundle.meta.goals.technique;
    const size = new Array<number>(values.length).fill(0);
    for (const t of all) size[t]!++;
    return values.map((_, i) => i).sort((a, b) => size[a]! - size[b]!);
  }, [bundle, values]);

  // Any first, then the techniques; `null` stands for Any.
  const items: (number | null)[] = [null, ...order];
  const activeIndex = Math.max(0, items.indexOf(current ?? null));
  const [focusIndex, setFocusIndex] = useState(activeIndex);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  // Where the strip scrolls (phones, beside the side panel), keep the picked choice in view.
  useEffect(() => {
    // The tab stop follows the active choice, unless focus is already on a choice here.
    if (!refs.current.some((el) => el === document.activeElement)) setFocusIndex(activeIndex);
    refs.current[activeIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeIndex, panelOpen]);

  const pick = (value: number | null): void => {
    const next = value === null || value === current ? undefined : value;
    setFilter("technique", next);
    if (next === undefined) return;
    const { search } = useApp.getState();
    const lit = litMask(allowedMask(goals, n, { ...filters, technique: next }, chips), search.results);
    const rows = focusRows(maskRows(lit), bundle.cluster, SETTINGS.technique.focusMinShare);
    if (rows.length > 0) frame(rows);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    // Arrows and Space are also flight keys (CameraRig listens on the window): inside the strip they stay here.
    if (e.key === " ") {
      e.stopPropagation();
      return;
    }
    const last = items.length - 1;
    // From the focused choice itself: a state update may not have landed yet when keys come fast.
    const from = Math.max(0, refs.current.indexOf(e.target as HTMLButtonElement));
    const step: Record<string, number> = { ArrowRight: from + 1, ArrowLeft: from - 1, Home: 0, End: last };
    const to = step[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const i = (to + items.length) % items.length;
    setFocusIndex(i);
    refs.current[i]?.focus();
  };

  return (
    <div className={`technique-dock ${panelOpen ? "is-beside-panel" : ""}`}>
      <div
        className="technique-strip"
        role="toolbar"
        aria-label="Technique"
        data-testid="technique-dock"
        onKeyDown={onKeyDown}
      >
        <span className="technique-label" aria-hidden="true">
          Technique
        </span>
        {items.map((value, i) => {
          const on = (value ?? undefined) === current;
          const count = value === null ? total : counts[value]!;
          const label = value === null ? "Any" : values[value]!;
          const off = count === 0 && !on;
          return (
            <button
              key={label}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              className={`technique ${on ? "is-on" : ""}`}
              aria-pressed={on}
              aria-label={`${label}, ${count.toLocaleString()} goals`}
              // aria-disabled rather than disabled, so arrow keys can still step over it.
              aria-disabled={off}
              tabIndex={i === focusIndex ? 0 : -1}
              onFocus={() => setFocusIndex(i)}
              onClick={() => {
                if (!off) pick(value);
              }}
            >
              <span className="technique-name">{label}</span>
              <span className="technique-count">{count.toLocaleString()}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

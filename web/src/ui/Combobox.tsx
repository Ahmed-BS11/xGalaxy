/**
 * A small accessible combobox: a text input that filters a list of options.
 *
 * Native selects cannot be searched and datalists render differently in every
 * browser and not at all on some phones; the player list has thousands of
 * names. This one follows the ARIA combobox pattern (focus stays in the input,
 * aria-activedescendant marks the active option): type to narrow, arrows to
 * move, Enter to pick, Escape to back out. Leaving the field keeps an exact
 * match, clears the value when emptied, and otherwise restores it.
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { fold } from "../search/matcher";
import { SETTINGS } from "../settings";
import { ChevronIcon, CloseIcon } from "./icons";

export interface ComboboxProps {
  label: string;
  options: readonly string[];
  /** Index into options; undefined = no value. */
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  placeholder?: string;
  testId?: string;
}

/** Options containing the text, those starting with it first; all of them for empty text. */
export function filterOptions(options: readonly string[], folded: readonly string[], text: string): number[] {
  const q = fold(text.trim());
  const all = options.map((_, i) => i);
  if (!q) return all;
  const starts: number[] = [];
  const contains: number[] = [];
  for (const i of all) {
    const at = folded[i]!.indexOf(q);
    if (at === 0) starts.push(i);
    else if (at > 0) contains.push(i);
  }
  return [...starts, ...contains];
}

export function Combobox({ label, options, value, onChange, placeholder = "Any", testId }: ComboboxProps) {
  const folded = useMemo(() => options.map((o) => fold(o)), [options]);
  const current = value !== undefined ? (options[value] ?? "") : "";
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const listId = `${id}-list`;
  const editing = text !== null;
  // While the field still shows the chosen value, list everything: the visitor is browsing, not searching.
  const query = editing && text !== current ? text : "";
  const matches = useMemo(() => filterOptions(options, folded, query), [options, folded, query]);
  const shown = matches.slice(0, SETTINGS.filters.maxOptions);
  const expanded = open && shown.length > 0;

  const close = (): void => {
    setOpen(false);
    setActive(-1);
    setText(null);
  };

  const pick = (i: number | undefined): void => {
    onChange(i);
    close();
  };

  const commit = (): void => {
    if (text === null) return;
    const t = fold(text.trim());
    if (!t) pick(undefined);
    else {
      const exact = folded.indexOf(t);
      if (exact >= 0) pick(exact);
      else close();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        if (text === null) setText(current);
      }
      const n = shown.length;
      if (n === 0) return;
      setActive((a) => (e.key === "ArrowDown" ? (a + 1) % n : a <= 0 ? n - 1 : a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const i = expanded && active >= 0 ? shown[active] : undefined;
      if (i !== undefined) pick(i);
      else commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (open) close();
      else input.current?.blur();
    } else if (e.key === "Tab") {
      commit();
    }
  };

  const optionId = (k: number): string => `${id}-opt-${k}`;
  return (
    <div className={`combo ${expanded ? "is-open" : ""}`}>
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        spellCheck={false}
        value={editing ? text : current}
        placeholder={placeholder}
        onFocus={(e) => {
          setText(current);
          setOpen(true);
          e.currentTarget.select();
        }}
        onClick={() => setOpen(true)}
        onBlur={commit}
        onChange={(e) => {
          setText(e.currentTarget.value);
          setOpen(true);
          setActive(e.currentTarget.value.trim() ? 0 : -1);
        }}
        onKeyDown={onKeyDown}
        data-testid={testId}
      />
      {value !== undefined && !editing ? (
        <button type="button" className="combo-clear" onClick={() => onChange(undefined)} aria-label={`Clear ${label}`}>
          <CloseIcon size={12} />
        </button>
      ) : (
        <span className="combo-chevron" aria-hidden="true">
          <ChevronIcon />
        </span>
      )}
      <div id={listId} role="listbox" aria-label={label} className="combo-list" hidden={!expanded}>
        {expanded
          ? shown.map((i, k) => (
              <div
                key={i}
                id={optionId(k)}
                role="option"
                aria-selected={k === active}
                className={`option ${k === active ? "is-active" : ""} ${i === value ? "is-current" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => k !== active && setActive(k)}
                onClick={() => pick(i)}
              >
                <span className="option-main">{options[i]}</span>
              </div>
            ))
          : null}
        {expanded && matches.length > shown.length ? (
          <div className="combo-more" role="presentation">
            {(matches.length - shown.length).toLocaleString()} more · keep typing
          </div>
        ) : null}
      </div>
    </div>
  );
}

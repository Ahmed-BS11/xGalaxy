/**
 * Pilot-seat instruments: a centre reticle, a speed readout and the flight guide.
 * No ship is drawn: the camera is the cockpit.
 *
 * The guide opens on the first visit and stays closed once dismissed
 * (localStorage); "?" or the help button brings it back. It is a non-modal
 * dialog: the sky stays live behind it, so a visitor can try a key while reading.
 */
import { Fragment, useCallback, useEffect, useRef } from "react";
import { pilot } from "../scene/pilot";
import { useApp } from "../state/store";
import { CloseIcon } from "./icons";
import "./hud.css";

export const HELP_SEEN_KEY = "xgalaxy.flightHelpSeen";

/** A binding: keycaps ("|" separates alternatives) or a pointer gesture, and what it does. */
type Binding = { keys?: readonly string[]; gesture?: string; text: string };
type Section = { id: string; title: string; rows: readonly Binding[] };

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

// Kept in step with KEY_THRUST (scene/flight.ts), the key and pointer handlers in
// scene/CameraRig.tsx and the search shortcut in SearchBar.tsx.
const SECTIONS: readonly Section[] = [
  {
    id: "move",
    title: "Move",
    rows: [
      { keys: ["W", "A", "S", "D"], text: "Fly around; arrow keys too" },
      { keys: ["E", "Q"], text: "Rise, sink; Space and C too" },
      { keys: ["Shift"], text: "Hold to boost" },
      { keys: ["+", "−"], text: "Cruise speed up or down" },
      { gesture: "Scroll", text: "Glide forward or back" },
      { gesture: "Hold click", text: "Fly ahead and steer" },
    ],
  },
  {
    id: "look",
    title: "Look",
    rows: [
      { gesture: "Drag", text: "Grab the sky to turn" },
      { keys: ["L"], text: "Lock mouse to steer; Esc frees" },
      { gesture: "Pinch", text: "Fly in or out (touch)" },
    ],
  },
  {
    id: "explore",
    title: "Explore",
    rows: [
      { gesture: "Hover", text: "Preview a goal" },
      { gesture: "Click", text: "Fly to a goal, open its details" },
      { keys: ["/", "|", MAC ? "⌘" : "Ctrl", "K"], text: "Search goals and players" },
      { keys: ["H"], text: "Fly back home" },
      { keys: ["?"], text: "Show this guide" },
    ],
  },
];

function seen(): boolean {
  try {
    return window.localStorage.getItem(HELP_SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

/** Escape in a text field belongs to that field (the search box clears itself). */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function Keys({ keys }: { keys: readonly string[] }) {
  return (
    <>
      {keys.map((k, i) =>
        k === "|" ? (
          <span key={i} className="hud-or">
            or
          </span>
        ) : (
          <kbd key={i} className="hud-kbd">
            {k}
          </kbd>
        ),
      )}
    </>
  );
}

export function FlightHud() {
  const helpOpen = useApp((s) => s.helpOpen);
  const setHelpOpen = useApp((s) => s.setHelpOpen);
  const mouseLook = useApp((s) => s.mouseLook);
  const dialog = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!seen()) setHelpOpen(true);
  }, [setHelpOpen]);

  const close = useCallback(() => {
    setHelpOpen(false);
    try {
      window.localStorage.setItem(HELP_SEEN_KEY, "1");
    } catch {
      // Private mode: the guide simply opens again next visit.
    }
  }, [setHelpOpen]);

  // Focus moves into the guide when it opens and back to where it came from when it closes.
  useEffect(() => {
    if (!helpOpen) return;
    const before = document.activeElement;
    dialog.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || isTyping(e.target)) return;
      e.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      // Focus that has since moved to another control (the search box, a filter) stays there.
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected) return;
      const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : toggle.current;
      back?.focus({ preventScroll: true });
    };
  }, [helpOpen, close]);

  return (
    <>
      <div className={`reticle ${mouseLook ? "reticle-on" : ""}`} aria-hidden="true" data-testid="reticle" />
      <div className="hud-speed" data-testid="flight-speed" aria-label="Speed">
        <span
          className="hud-speed-value"
          ref={(el) => {
            pilot.hud = el;
          }}
        >
          0.0× · cruise 1.0×
        </span>
        <button
          ref={toggle}
          type="button"
          className="hud-help-toggle"
          onClick={() => (helpOpen ? close() : setHelpOpen(true))}
          aria-label="Flight controls"
          aria-expanded={helpOpen}
          aria-controls="flight-help"
          data-testid="help-toggle"
        >
          ?
        </button>
      </div>
      {helpOpen ? (
        <>
          <div className="hud-scrim" aria-hidden="true" />
          <section
            ref={dialog}
            id="flight-help"
            className="hud-guide"
            role="dialog"
            aria-modal="false"
            aria-labelledby="flight-help-title"
            tabIndex={-1}
            data-testid="flight-help"
          >
            <header className="hud-guide-head">
              <h2 id="flight-help-title">Flight controls</h2>
              <button type="button" className="hud-icon-button" onClick={close} aria-label="Close controls" data-testid="help-close">
                <CloseIcon />
              </button>
            </header>
            <div className="hud-guide-body">
              {SECTIONS.map((s) => (
                <section key={s.id} className={`hud-guide-section hud-guide-${s.id}`} aria-labelledby={`flight-help-${s.id}`}>
                  <h3 id={`flight-help-${s.id}`}>{s.title}</h3>
                  <dl>
                    {s.rows.map((r) => (
                      <Fragment key={r.text}>
                        <dt>{r.keys ? <Keys keys={r.keys} /> : <span className="hud-gesture">{r.gesture}</span>}</dt>
                        <dd>{r.text}</dd>
                      </Fragment>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
            <footer className="hud-guide-foot">
              <span className="hud-guide-hint">
                Press <kbd className="hud-kbd">?</kbd> to open this again
              </span>
              <button type="button" className="hud-primary" onClick={close}>
                Start flying
              </button>
            </footer>
          </section>
        </>
      ) : null}
    </>
  );
}

/**
 * Pilot-seat instruments: a centre reticle, a speed readout and the controls
 * overlay. No ship is drawn: the camera is the cockpit.
 *
 * The overlay opens on the first visit and stays closed once dismissed
 * (localStorage); "?" or the help button brings it back.
 */
import { useEffect } from "react";
import { pilot } from "../scene/pilot";
import { useApp } from "../state/store";

export const HELP_SEEN_KEY = "xgalaxy.flightHelpSeen";

const CONTROLS: readonly [string, string][] = [
  ["W A S D · arrows", "fly forward, back and sideways"],
  ["E / Space · Q / C", "rise · sink"],
  ["Shift (hold)", "boost"],
  ["Hold left button", "fly forward; move the mouse to steer, add Shift to boost"],
  ["Mouse wheel", "glide forward · back"],
  ["+ / −", "cruise speed"],
  ["Drag", "look around: the sky follows the cursor"],
  ["L", "lock the mouse to steer; the reticle picks stars (Esc frees it)"],
  ["Click a star", "fly to it and open its details"],
  ["H", "fly back home"],
  ["?", "show this help"],
];

function seen(): boolean {
  try {
    return window.localStorage.getItem(HELP_SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function FlightHud() {
  const helpOpen = useApp((s) => s.helpOpen);
  const setHelpOpen = useApp((s) => s.setHelpOpen);
  const mouseLook = useApp((s) => s.mouseLook);

  useEffect(() => {
    if (!seen()) setHelpOpen(true);
  }, [setHelpOpen]);

  const close = () => {
    setHelpOpen(false);
    try {
      window.localStorage.setItem(HELP_SEEN_KEY, "1");
    } catch {
      // Private mode: the overlay simply opens again next visit.
    }
  };

  return (
    <>
      <div className={`reticle ${mouseLook ? "reticle-on" : ""}`} aria-hidden="true" data-testid="reticle" />
      <div className="flight-speed muted" data-testid="flight-speed" aria-label="Speed">
        <span
          ref={(el) => {
            pilot.hud = el;
          }}
        >
          0.0× · cruise 1.0×
        </span>
        <button
          type="button"
          className="icon-button help-button"
          onClick={() => (helpOpen ? close() : setHelpOpen(true))}
          aria-label="Flight controls"
          aria-expanded={helpOpen}
          data-testid="help-toggle"
        >
          ?
        </button>
      </div>
      {helpOpen ? (
        <section className="flight-help" role="dialog" aria-label="Flight controls" data-testid="flight-help">
          <header>
            <h2>Flight controls</h2>
            <button type="button" className="icon-button" onClick={close} aria-label="Close controls" data-testid="help-close">
              ✕
            </button>
          </header>
          <dl>
            {CONTROLS.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <button type="button" className="button" onClick={close}>
            Start flying
          </button>
        </section>
      ) : null}
    </>
  );
}

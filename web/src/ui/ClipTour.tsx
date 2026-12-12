/**
 * "Clips" button: flies to the next goal that has a curated clip and opens it,
 * so clip stars can be found among thousands without hunting for their markers.
 *
 * Each press selects the next clip goal: the camera flies to it and the side
 * panel opens with the clip playing. Clips the player has refused to show are skipped.
 * Pointing at the button warms the connection to the player and fetches the
 * next clip's poster, so the panel starts a beat sooner.
 */
import { useState } from "react";
import { useClips } from "../state/clips";
import { warmClipEmbed } from "./ClipPreview";
import { useApp } from "../state/store";
import "./hud.css";

/** The clip row after `current` in `rows`, skipping blocked ones; null when none is left. */
export function nextClipRow(rows: readonly number[], current: number | null, blocked: ReadonlySet<number>): number | null {
  const open = rows.filter((r) => !blocked.has(r));
  if (open.length === 0) return null;
  const i = current === null ? -1 : open.indexOf(current);
  return open[(i + 1) % open.length]!;
}

export function ClipTour() {
  const clips = useClips((s) => s.clips);
  const blocked = useClips((s) => s.blocked);
  const [current, setCurrent] = useState<number | null>(null);
  if (!clips || clips.size === 0) return null;
  const rows = [...clips.keys()];
  const open = rows.filter((r) => !blocked.has(r));
  if (open.length === 0) return null;
  const position = current === null ? -1 : open.indexOf(current);

  const warm = () => {
    const row = nextClipRow(rows, current, blocked);
    warmClipEmbed(row === null ? null : (clips.get(row) ?? null));
  };

  const next = () => {
    const row = nextClipRow(rows, current, blocked);
    if (row === null) return;
    setCurrent(row);
    useApp.getState().select(row);
  };

  return (
    <button
      type="button"
      className="clip-tour"
      onClick={next}
      onPointerEnter={warm}
      onFocus={warm}
      title="Fly to the next goal with a video clip"
      data-testid="clip-tour"
    >
      <svg className="clip-tour-icon" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
        <path d="M2.5 1.6v6.8a.6.6 0 0 0 .9.5l5.6-3.4a.6.6 0 0 0 0-1L3.4 1.1a.6.6 0 0 0-.9.5Z" fill="currentColor" />
      </svg>
      {position >= 0 ? (
        `Clip ${position + 1} / ${open.length}`
      ) : (
        <>
          Watch goal clips <span className="clip-tour-count">({open.length})</span>
        </>
      )}
    </button>
  );
}

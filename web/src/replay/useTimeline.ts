/**
 * Drives a replay timeline value T from 0 to 1 with requestAnimationFrame.
 *
 * "once" plays to the end and stops; "loop" pauses briefly on the finished
 * picture and starts again. Scrubbing pauses playback so the user keeps control.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { advance } from "./timeline";

export type PlayMode = "once" | "loop";

export interface TimelineOptions {
  durationMs: number;
  mode: PlayMode;
  autoplay: boolean;
  loopPauseMs: number;
  /** Restart from 0 whenever this key changes (e.g. a new goal). */
  resetKey: unknown;
}

export interface Timeline {
  T: number;
  playing: boolean;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (T: number) => void;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

export function useTimeline({ durationMs, mode, autoplay, loopPauseMs, resetKey }: TimelineOptions): Timeline {
  const reduced = prefersReducedMotion();
  const [T, setT] = useState(reduced ? 1 : 0);
  const [playing, setPlaying] = useState(autoplay && !reduced);
  const tRef = useRef(T);
  tRef.current = T;

  useEffect(() => {
    setT(reduced ? 1 : 0);
    setPlaying(autoplay && !reduced);
  }, [resetKey, autoplay, reduced]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let holdUntil = 0;
    // Restarting a finished replay starts it from the beginning.
    if (tRef.current >= 1) {
      tRef.current = 0;
      setT(0);
    }
    const tick = (now: number): void => {
      const dt = now - last;
      last = now;
      if (holdUntil > 0) {
        if (now >= holdUntil) {
          holdUntil = 0;
          tRef.current = 0;
          setT(0);
        }
      } else {
        const { T: next, ended } = advance(tRef.current >= 1 ? 0 : tRef.current, dt, durationMs);
        setT(next);
        tRef.current = next;
        if (ended) {
          if (mode === "once") {
            setPlaying(false);
            return;
          }
          holdUntil = now + loopPauseMs;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, durationMs, mode, loopPauseMs]);

  const play = useCallback(() => setPlaying(true), []);
  const pause = useCallback(() => setPlaying(false), []);
  const toggle = useCallback(() => setPlaying((p) => !p), []);
  const seek = useCallback((value: number) => {
    setPlaying(false);
    setT(Math.min(1, Math.max(0, value)));
  }, []);
  return { T, playing, play, pause, toggle, seek };
}

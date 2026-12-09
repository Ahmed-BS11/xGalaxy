/**
 * The real-footage player: a muted, looping YouTube embed trimmed to the goal,
 * for goals with a curated clip. The hover card shows it bare as a preview; the
 * side panel shows it large with the player's controls, so it stays on screen
 * while the viewer unmutes, pauses or goes full screen.
 *
 * The iframe is the expensive part (a player page, scripts, video segments), so
 * it is created only after the pointer has rested on the star for
 * SETTINGS.hover.clipDelayMs; sweeping across the sky never spawns one. There is
 * a single hover card, and this component renders one iframe keyed by row, so at
 * most one preview is ever live; it is torn down as soon as the hover ends or moves.
 *
 * A clip whose owner blocks display on other sites reports a player error
 * instead of playing; `onBlocked` then lets the card fall back to the replay
 * rather than show the player's error screen.
 */
import { useEffect, useRef, useState } from "react";
import type { Highlight } from "../bundle/types";
import { SETTINGS } from "../settings";
import {
  clipEnd,
  EMBED_ORIGIN,
  LISTENING,
  loopAction,
  parsePlayerMessage,
  playerCommand,
  playerError,
  youtubeClipUrl,
} from "./youtube";

/**
 * True once `key` has stayed the same for `delayMs`; false again as soon as it changes.
 *
 * Reset during render on every change (null included), so returning to a star that
 * had settled earlier waits the full delay again instead of embedding at once.
 */
export function useSettled(key: unknown, delayMs: number): boolean {
  const [state, setState] = useState<{ key: unknown; settled: boolean }>({ key, settled: false });
  if (state.key !== key) setState({ key, settled: false });
  useEffect(() => {
    if (key === null || key === undefined) return;
    const timer = setTimeout(() => setState((s) => (s.key === key ? { key, settled: true } : s)), delayMs);
    return () => clearTimeout(timer);
  }, [key, delayMs]);
  return key !== null && key !== undefined && state.key === key && state.settled;
}

export function ClipPreview({
  highlight,
  onBlocked,
  controls = false,
}: {
  highlight: Highlight;
  onBlocked?: (code: number) => void;
  controls?: boolean;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const blockedRef = useRef(onBlocked);
  blockedRef.current = onBlocked;
  const { fallbackS, loopMarginS, handshakeMs } = SETTINGS.hover.clip;
  const start = highlight.start_s;
  const end = clipEnd(highlight, fallbackS);
  const src = youtubeClipUrl(highlight, fallbackS, window.location.origin, controls);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let heard = false;
    const post = (msg: string) => frame.contentWindow?.postMessage(msg, EMBED_ORIGIN);
    // The player only reports its time after a "listening" handshake, and ignores
    // one sent before it is ready, so repeat it until the first message arrives.
    const handshake = setInterval(() => {
      if (heard) clearInterval(handshake);
      else post(LISTENING);
    }, handshakeMs);
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.origin !== EMBED_ORIGIN) return;
      const code = playerError(e.data);
      if (code !== null) {
        heard = true;
        blockedRef.current?.(code);
        return;
      }
      const info = parsePlayerMessage(e.data);
      if (!info) return;
      heard = true;
      if (loopAction(info, start, end, loopMarginS) === "seek") {
        post(playerCommand("seekTo", [start, true]));
        post(playerCommand("playVideo"));
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      clearInterval(handshake);
      window.removeEventListener("message", onMessage);
    };
  }, [src, start, end, loopMarginS, handshakeMs]);

  return (
    <iframe
      ref={ref}
      className={controls ? "clip-player" : "clip-preview"}
      src={src}
      title={controls ? "Goal clip" : "Goal clip preview"}
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen={controls}
      referrerPolicy="strict-origin-when-cross-origin"
      tabIndex={controls ? 0 : -1}
      data-testid={controls ? "clip-player" : "clip-preview"}
    />
  );
}

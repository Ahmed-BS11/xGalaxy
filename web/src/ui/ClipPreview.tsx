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
 * The player page takes seconds to load and seek, showing black, its own
 * spinner or a frame from before the goal meanwhile. The iframe therefore stays
 * transparent over a backdrop (the panel shows the video's poster, the hover
 * card its running replay) until the player reports it is playing at the clip
 * start, then fades in; a small ring marks the wait.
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
  clipOnScreen,
  EMBED_ORIGIN,
  EMBED_WARM_HOSTS,
  LISTENING,
  loopAction,
  mergePlayerInfo,
  parsePlayerMessage,
  playerCommand,
  playerError,
  type PlayerInfo,
  youtubeClipUrl,
  youtubeThumbnailUrl,
} from "./youtube";

let warmedAt = Number.NEGATIVE_INFINITY;
const postersFetched = new Set<string>();

/**
 * Get ready for a clip the viewer is likely to open: connect to the embed's
 * hosts and fetch its poster, so the player page and the poster do not wait on
 * DNS and TLS. Called on intent (resting on a clip star, pointing at the clips
 * button), not at page load, because browsers drop an unused preconnected socket
 * after about ten seconds; hence also the re-warm after SETTINGS.hover.clip.warmTtlMs.
 */
export function warmClipEmbed(highlight: Pick<Highlight, "youtube_id"> | null): void {
  const now = performance.now();
  if (now - warmedAt > SETTINGS.hover.clip.warmTtlMs) {
    warmedAt = now;
    document.head.querySelectorAll("link[data-clip-warm]").forEach((l) => l.remove());
    for (const href of EMBED_WARM_HOSTS) {
      const link = document.createElement("link");
      link.rel = "preconnect";
      link.href = href;
      link.dataset.clipWarm = "";
      document.head.appendChild(link);
    }
  }
  if (highlight && !postersFetched.has(highlight.youtube_id)) {
    postersFetched.add(highlight.youtube_id);
    // Into the HTTP cache, so the panel's poster paints on its first frame.
    new Image().src = youtubeThumbnailUrl(highlight);
  }
}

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
  poster = false,
}: {
  highlight: Highlight;
  onBlocked?: (code: number) => void;
  controls?: boolean;
  /** Show the video's poster under the player while it loads (else whatever is behind shows through). */
  poster?: boolean;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const blockedRef = useRef(onBlocked);
  blockedRef.current = onBlocked;
  const [live, setLive] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const { fallbackS, loopMarginS, handshakeMs, revealTimeoutMs } = SETTINGS.hover.clip;
  const start = highlight.start_s;
  const end = clipEnd(highlight, fallbackS);
  const src = youtubeClipUrl(highlight, fallbackS, window.location.origin, controls);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let heard = false;
    let known: PlayerInfo = {};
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
      known = mergePlayerInfo(known, info);
      if (clipOnScreen(known, start)) setLive(true);
      if (loopAction(info, start, end, loopMarginS) === "seek") {
        post(playerCommand("seekTo", [start, true]));
        post(playerCommand("playVideo"));
      }
    };
    window.addEventListener("message", onMessage);
    // A player that never starts on its own (autoplay refused, API messages lost)
    // must still be reachable: with controls, show it anyway so it can be started
    // by hand. The bare preview has nothing to offer then and stays hidden.
    const reveal = controls ? setTimeout(() => setLive(true), revealTimeoutMs) : undefined;
    return () => {
      clearInterval(handshake);
      clearTimeout(reveal);
      window.removeEventListener("message", onMessage);
    };
  }, [src, start, end, loopMarginS, handshakeMs, controls, revealTimeoutMs]);

  return (
    <div className={`clip-frame${live ? " is-live" : ""}`} data-testid="clip-frame" data-live={live}>
      {poster && !posterFailed ? (
        <img
          className="clip-poster"
          src={youtubeThumbnailUrl(highlight)}
          alt=""
          decoding="async"
          referrerPolicy="strict-origin-when-cross-origin"
          onError={() => setPosterFailed(true)}
          data-testid="clip-poster"
        />
      ) : null}
      {live ? null : <span className="clip-loading" role="status" aria-label="Loading clip" />}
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
    </div>
  );
}

/**
 * The real-footage player: a looping YouTube embed trimmed to the goal, for
 * goals with a curated clip. The hover card shows it muted as a preview; the
 * side panel shows it large, with sound and the player's controls, so it stays
 * on screen while the viewer pauses or goes full screen.
 *
 * Cards hold a ClipBox (the backdrop and loading ring); the iframe itself is
 * rendered by ClipStage and laid over the box (see clipStage.ts). The player is
 * then never re-parented, so the preview a viewer has been watching keeps
 * playing when the click opens the panel, instead of a new player loading there
 * (SETTINGS.hover.clip.handOff).
 *
 * The iframe is the expensive part (a player page, scripts, video segments), so
 * a preview is created only after the pointer has rested on the star for
 * SETTINGS.hover.clipDelayMs; sweeping across the sky never spawns one. There is
 * a single hover box and a single panel box, so at most one preview is ever
 * live; it is torn down as soon as the hover ends or moves.
 *
 * The player page takes seconds to load and seek, showing black, its own
 * spinner or a frame from before the goal meanwhile. The iframe therefore stays
 * transparent over the backdrop (the panel shows the video's poster, the hover
 * card its running replay) until the player reports it is playing at the clip
 * start, then fades in; a small ring marks the wait.
 *
 * A clip whose owner blocks display on other sites reports a player error
 * instead of playing; it is then marked blocked and the cards fall back to the
 * replay rather than show the player's error screen.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Highlight } from "../bundle/types";
import { SETTINGS } from "../settings";
import { markClipBlocked } from "../state/clips";
import { claimSlot, releaseSlot, setClipLive, type SlotKind, stableOrder, stagePlayers, type StagedPlayer, useClipStage } from "./clipStage";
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
  soundRefused,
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

/** The box a card shows clip footage in: its backdrop and loading ring, with the player laid over it. */
export function ClipBox({ kind, highlight, poster = false }: { kind: SlotKind; highlight: Highlight; poster?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const live = useClipStage((s) => s.live.has(highlight.row));
  const [posterFailed, setPosterFailed] = useState(false);
  // Layout effect: when a click opens the previewed goal, the hover card releases
  // its box and the panel claims one in the same commit, so the player is handed
  // over without a frame in which no slot wants it.
  useLayoutEffect(() => {
    const el = ref.current!;
    claimSlot(kind, { row: highlight.row, highlight, el });
    return () => releaseSlot(kind, el);
  }, [kind, highlight]);
  return (
    <div ref={ref} className={`clip-frame${live ? " is-live" : ""}`} data-testid="clip-frame" data-live={live}>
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
    </div>
  );
}

/** The ancestors that clip `el` (overflow other than visible), e.g. the scrolling side panel. */
function clippingAncestors(el: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
    const cs = getComputedStyle(a);
    if (cs.overflowX !== "visible" || cs.overflowY !== "visible") out.push(a);
  }
  return out;
}

/**
 * One player, laid over its slot's box every frame (the box moves with card
 * animations and panel scrolling), clipped to what of the box is visible. Its
 * DOM node never moves, so changing slot does not reload it.
 */
function StagePlayer({ row, highlight, kind, el, controls }: StagedPlayer) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const live = useClipStage((s) => s.live.has(row));
  const [ready, setReady] = useState(false);
  // When the page last unmuted this player (-Infinity: not since the last check).
  const unmutedAt = useRef(Number.NEGATIVE_INFINITY);
  const { fallbackS, loopMarginS, handshakeMs, revealTimeoutMs, soundCheckMs } = SETTINGS.hover.clip;
  const start = highlight.start_s;
  const end = clipEnd(highlight, fallbackS);
  // Fixed for the player's lifetime: a new src would reload it.
  const [src] = useState(() => youtubeClipUrl(highlight, fallbackS, window.location.origin, controls));

  useEffect(() => () => setClipLive(row, false), [row]);

  useLayoutEffect(() => {
    const wrap = wrapRef.current!;
    const clippers = clippingAncestors(el);
    const radius = getComputedStyle(el).borderTopLeftRadius;
    let last = "";
    let raf = 0;
    const place = () => {
      const r = el.getBoundingClientRect();
      let { top, left, right, bottom } = r;
      for (const c of clippers) {
        const cr = c.getBoundingClientRect();
        top = Math.max(top, cr.top);
        left = Math.max(left, cr.left);
        right = Math.min(right, cr.right);
        bottom = Math.min(bottom, cr.bottom);
      }
      const inset = [top - r.top, r.right - right, r.bottom - bottom, left - r.left].map((v) => `${Math.max(0, v)}px`).join(" ");
      const key = `${r.left},${r.top},${r.width},${r.height},${inset}`;
      if (key !== last) {
        last = key;
        wrap.style.transform = `translate(${r.left}px, ${r.top}px)`;
        wrap.style.width = `${r.width}px`;
        wrap.style.height = `${r.height}px`;
        wrap.style.clipPath = `inset(${inset} round ${radius})`;
      }
      raf = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(raf);
  }, [el]);

  useEffect(() => {
    const frame = frameRef.current;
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
        markClipBlocked(row);
        return;
      }
      const info = parsePlayerMessage(e.data);
      if (!info) return;
      if (!heard) setReady(true);
      heard = true;
      known = mergePlayerInfo(known, info);
      if (soundRefused(info, performance.now() - unmutedAt.current, soundCheckMs)) {
        unmutedAt.current = Number.NEGATIVE_INFINITY;
        post(playerCommand("mute"));
        post(playerCommand("playVideo"));
        return;
      }
      if (clipOnScreen(known, start)) setClipLive(row, true);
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
  }, [row, start, end, loopMarginS, handshakeMs, soundCheckMs]);

  // Sound follows the slot: the panel plays it, the hover preview never does. The
  // click that opened the panel lets the player (allow="autoplay") keep playing
  // unmuted; without one (a deep link at page load) unmuting would pause it, so
  // it is not tried, and a browser that pauses it anyway gets it back muted.
  useEffect(() => {
    if (!ready) return;
    const sound = kind === "panel" && (navigator.userActivation?.hasBeenActive ?? true);
    unmutedAt.current = sound ? performance.now() : Number.NEGATIVE_INFINITY;
    frameRef.current?.contentWindow?.postMessage(playerCommand(sound ? "unMute" : "mute"), EMBED_ORIGIN);
  }, [kind, ready]);

  // A panel player that never starts on its own (autoplay refused, API messages
  // lost) must still be reachable: show it anyway so it can be started by hand.
  // The bare preview has nothing to offer then and stays hidden.
  useEffect(() => {
    if (kind !== "panel") return;
    const reveal = setTimeout(() => setClipLive(row, true), revealTimeoutMs);
    return () => clearTimeout(reveal);
  }, [kind, row, revealTimeoutMs]);

  const panel = kind === "panel";
  return (
    <div ref={wrapRef} className={`clip-stage-player is-${kind}${live ? " is-live" : ""}`} data-slot={kind}>
      <iframe
        ref={frameRef}
        src={src}
        title={panel ? "Goal clip" : "Goal clip preview"}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        tabIndex={panel ? 0 : -1}
        data-testid={panel ? "clip-player" : "clip-preview"}
      />
    </div>
  );
}

/**
 * Every clip player on the page (at most a panel player and a hover preview),
 * each laid over its slot's box. Rendered once, after the cards.
 */
export function ClipStage() {
  const slots = useClipStage((s) => s.slots);
  const seen = useRef(new Map<string, number>());
  const players = stableOrder(stagePlayers(slots, SETTINGS.hover.clip.handOff), seen.current);
  return (
    <div className="clip-stage">
      {players.map((p) => (
        <StagePlayer key={p.id} {...p} />
      ))}
    </div>
  );
}

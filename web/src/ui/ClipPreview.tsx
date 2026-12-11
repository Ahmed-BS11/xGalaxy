/**
 * The real-footage player: a looping YouTube embed trimmed to the goal, for
 * goals with a curated clip. The hover card shows it muted as a preview; the
 * side panel shows it large, with sound and the player's controls, so it stays
 * on screen while the viewer pauses or goes full screen.
 *
 * Cards hold a ClipBox (the backdrop and loading ring); the iframes are
 * rendered by ClipStage and laid over the box (see clipStage.ts). A new player
 * spends 1-1.5 s on its page and scripts before it even asks for video, so on an
 * idle moment after the sky is up ClipStage starts one warm player per slot kind
 * (bare and muted for the hover card, with controls for the panel), and each
 * goal is then switched into it. A goal opened before they are up gets a player
 * created for it, as do all goals if warm-up is off.
 *
 * Previews only start after the pointer has rested on the star for
 * SETTINGS.hover.clipDelayMs; sweeping across the sky never loads a clip. There
 * is a single hover box and a single panel box, so at most one preview plays.
 * While a preview plays and the panel is closed, the warm panel player loads the
 * same clip hidden and waits at its start, so the click that opens it plays at once.
 *
 * Until the player plays the goal it shows black, its spinner or a frame from
 * before the seek, so it stays transparent over the backdrop (the panel shows
 * the video's poster, the hover card its running replay) and fades in when it
 * reports playing at the clip start; a small ring marks the wait.
 *
 * A clip whose owner blocks display on other sites reports a player error
 * instead of playing; it is then marked blocked and the cards fall back to the
 * replay rather than show the player's error screen.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Highlight } from "../bundle/types";
import { SETTINGS } from "../settings";
import { markClipBlocked, useClips } from "../state/clips";
import {
  claimSlot,
  releaseSlot,
  setClipLive,
  setWarmReady,
  type SlotKind,
  stableOrder,
  stagePlayers,
  type StagedPlayer,
  useClipStage,
  warmPanelTarget,
} from "./clipStage";
import {
  clipEnd,
  clipOnScreen,
  EMBED_ORIGIN,
  EMBED_WARM_HOSTS,
  LISTENING,
  loadClipCommand,
  loopAction,
  mergePlayerInfo,
  onClip,
  PLAYER_PLAYING,
  parsePlayerMessage,
  playerCommand,
  playerError,
  type PlayerInfo,
  soundRefused,
  youtubeClipUrl,
  youtubeThumbnailUrl,
  youtubeWarmUrl,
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
 * Lay `wrapRef` over `el` every frame (the box moves with card animations and
 * panel scrolling), clipped to what of the box is visible. Without a box the
 * player waits in a panel-sized spot at the right edge, transparent: an
 * off-screen or zero-size frame would be throttled, and a tiny one would pick a
 * low video quality and rebuffer when shown.
 */
function useLayOver(wrapRef: RefObject<HTMLDivElement | null>, el: HTMLElement | null): void {
  useLayoutEffect(() => {
    const wrap = wrapRef.current!;
    const clippers = el ? clippingAncestors(el) : [];
    const radius = el ? getComputedStyle(el).borderTopLeftRadius : "0px";
    let last = "";
    let raf = 0;
    const place = () => {
      const { width: w, height: h } = SETTINGS.hover.clip.warm.parkSizePx;
      const r = el ? el.getBoundingClientRect() : new DOMRect(window.innerWidth - w, 0, w, h);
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
  }, [wrapRef, el]);
}

/** Whether the panel may play sound: only after a click (a deep link at page load stays muted). */
function soundAllowed(): boolean {
  return navigator.userActivation?.hasBeenActive ?? true;
}

/**
 * A player created for one goal, when its slot's warm player is not ready (or
 * warm-up is off). Loads trimmed to the clip and autoplays muted.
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
  useLayOver(wrapRef, el);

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
      const before = known;
      known = mergePlayerInfo(known, info);
      if (soundRefused(before, info, performance.now() - unmutedAt.current, soundCheckMs)) {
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

  // The click that opened the panel lets the player (allow="autoplay") play with
  // sound; a browser that pauses it anyway gets it back muted.
  useEffect(() => {
    if (!ready || kind !== "panel" || !soundAllowed()) return;
    unmutedAt.current = performance.now();
    frameRef.current?.contentWindow?.postMessage(playerCommand("unMute"), EMBED_ORIGIN);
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
        allowFullScreen={panel}
        referrerPolicy="strict-origin-when-cross-origin"
        tabIndex={panel ? 0 : -1}
        data-testid={panel ? "clip-player" : "clip-preview"}
      />
    </div>
  );
}

/** The clip a warm player holds: the goal, whether it is on screen, and how far it got. */
interface Loaded {
  highlight: Highlight;
  show: boolean;
  /** Its updates describe this clip (not the previous one) since the switch. */
  synced: boolean;
  /** Loaded hidden and paused at its start, ready to play. */
  primed: boolean;
}

/**
 * A player started once, on an idle moment, that takes each goal of its slot
 * kind by switching videos (see youtubeWarmUrl). Between goals it is paused and
 * parked, transparent. A player error marks that clip blocked and restarts the
 * player, so the next goal finds it working.
 */
function WarmPlayer({ kind, warmVideo }: { kind: SlotKind; warmVideo: string }) {
  const [generation, setGeneration] = useState(0);
  return <WarmFrame key={generation} kind={kind} warmVideo={warmVideo} onBroken={() => setGeneration((g) => g + 1)} />;
}

function WarmFrame({ kind, warmVideo, onBroken }: { kind: SlotKind; warmVideo: string; onBroken: () => void }) {
  const panel = kind === "panel";
  const frameRef = useRef<HTMLIFrameElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const slot = useClipStage((s) => (s.slots[kind]?.viaWarm ? s.slots[kind] : null));
  // Two selectors with stable results (a highlight, a boolean), so the store does not re-render on every read.
  const targetOf = (s: ReturnType<typeof useClipStage.getState>) =>
    panel ? warmPanelTarget(s.slots, SETTINGS.hover.clip.warm.prebuffer) : s.slots.hover?.viaWarm ? { highlight: s.slots.hover.highlight, show: true } : null;
  const targetClip = useClipStage((s) => targetOf(s)?.highlight ?? null);
  const show = useClipStage((s) => targetOf(s)?.show ?? false);
  const live = useClipStage((s) => (slot ? s.live.has(slot.row) : false));
  const loaded = useRef<Loaded | null>(null);
  const known = useRef<PlayerInfo>({});
  const unmutedAt = useRef(Number.NEGATIVE_INFINITY);
  const brokenRef = useRef(onBroken);
  brokenRef.current = onBroken;
  const { fallbackS, loopMarginS, handshakeMs, revealTimeoutMs, soundCheckMs } = SETTINGS.hover.clip;
  const [src] = useState(() => youtubeWarmUrl(warmVideo, window.location.origin, panel));

  useLayOver(wrapRef, slot?.el ?? null);

  useEffect(() => {
    const frame = frameRef.current!;
    let heard = false;
    const post = (msg: string) => frame.contentWindow?.postMessage(msg, EMBED_ORIGIN);
    const handshake = setInterval(() => {
      if (heard) clearInterval(handshake);
      else post(LISTENING);
    }, handshakeMs);
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.origin !== EMBED_ORIGIN) return;
      const code = playerError(e.data);
      if (code !== null) {
        if (loaded.current) markClipBlocked(loaded.current.highlight.row);
        brokenRef.current();
        return;
      }
      const info = parsePlayerMessage(e.data);
      if (!info) return;
      if (!heard) {
        heard = true;
        setReady(true);
        setWarmReady(kind, true);
      }
      const before = known.current;
      known.current = mergePlayerInfo(known.current, info);
      const clip = loaded.current;
      if (!clip) return;
      const h = clip.highlight;
      if (!clip.synced) {
        if (!onClip(known.current, h, fallbackS)) return;
        clip.synced = true;
      }
      if (!clip.show) {
        // Loaded ahead of a click: stop on the goal's first frames and keep them buffered.
        if (!clip.primed && known.current.playerState === PLAYER_PLAYING) {
          clip.primed = true;
          post(playerCommand("pauseVideo"));
        }
        return;
      }
      if (soundRefused(before, info, performance.now() - unmutedAt.current, soundCheckMs)) {
        unmutedAt.current = Number.NEGATIVE_INFINITY;
        post(playerCommand("mute"));
        post(playerCommand("playVideo"));
        return;
      }
      if (clipOnScreen(known.current, h.start_s)) setClipLive(h.row, true);
      if (loopAction(info, h.start_s, clipEnd(h, fallbackS), loopMarginS) === "seek") {
        post(playerCommand("seekTo", [h.start_s, true]));
        post(playerCommand("playVideo"));
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      clearInterval(handshake);
      window.removeEventListener("message", onMessage);
      setWarmReady(kind, false);
    };
  }, [kind, fallbackS, loopMarginS, handshakeMs, soundCheckMs]);

  // Switch to the target clip, or pause between goals.
  useEffect(() => {
    if (!ready) return;
    const post = (msg: string) => frameRef.current?.contentWindow?.postMessage(msg, EMBED_ORIGIN);
    const prev = loaded.current;
    if (prev?.show && (!targetClip || prev.highlight.row !== targetClip.row || !show)) setClipLive(prev.highlight.row, false);
    if (!targetClip) {
      if (prev) prev.show = false;
      post(playerCommand("pauseVideo"));
      post(playerCommand("mute"));
      return;
    }
    const same = prev !== null && prev.highlight.youtube_id === targetClip.youtube_id && prev.highlight.start_s === targetClip.start_s;
    if (same) {
      // Already loaded (ahead of the click, or shown before): play it from the goal.
      // The seek also wakes a paused player sooner than playVideo alone (measured).
      if (show && prev.synced) post(playerCommand("seekTo", [targetClip.start_s, true]));
      prev.show = show;
      prev.highlight = targetClip;
      if (show) post(playerCommand("playVideo"));
      else if (prev.primed) post(playerCommand("pauseVideo"));
    } else {
      loaded.current = { highlight: targetClip, show, synced: false, primed: false };
      known.current = {};
      post(loadClipCommand(targetClip, fallbackS));
    }
    const sound = panel && show && soundAllowed();
    unmutedAt.current = sound ? performance.now() : Number.NEGATIVE_INFINITY;
    post(playerCommand(sound ? "unMute" : "mute"));
  }, [ready, targetClip, show, panel, fallbackS]);

  // As for a player created per goal: show the panel anyway if it never starts.
  const shownRow = panel && slot ? slot.row : null;
  useEffect(() => {
    if (shownRow === null) return;
    const reveal = setTimeout(() => setClipLive(shownRow, true), revealTimeoutMs);
    return () => clearTimeout(reveal);
  }, [shownRow, revealTimeoutMs]);

  const shown = slot !== null;
  return (
    <div
      ref={wrapRef}
      className={`clip-stage-player is-${kind}${shown && live ? " is-live" : ""}`}
      data-slot={shown ? kind : undefined}
      data-warm={kind}
      data-warm-ready={ready}
      aria-hidden={!shown}
    >
      <iframe
        ref={frameRef}
        src={src}
        title={panel ? "Goal clip" : "Goal clip preview"}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen={panel}
        referrerPolicy="strict-origin-when-cross-origin"
        tabIndex={shown && panel ? 0 : -1}
        data-testid={shown ? (panel ? "clip-player" : "clip-preview") : `clip-warm-${kind}`}
      />
    </div>
  );
}

/**
 * The video a warm player starts with: any curated clip, once highlights are
 * in, the sky has been up for SETTINGS.hover.clip.warm.delayMs and the browser
 * is idle. Null until then, and always with warm-up off.
 */
function useWarmVideo(): string | null {
  const clips = useClips((s) => s.clips);
  const first = clips && clips.size > 0 ? clips.values().next().value!.youtube_id : null;
  const [video, setVideo] = useState<string | null>(null);
  useEffect(() => {
    // Tests may switch warm-up off before the page loads (window.__XGALAXY_WARM_PLAYERS__ = false).
    const optedOut = (window as { __XGALAXY_WARM_PLAYERS__?: boolean }).__XGALAXY_WARM_PLAYERS__ === false;
    if (!first || video || !SETTINGS.hover.clip.warm.enabled || optedOut) return;
    let idle = 0;
    const timer = setTimeout(() => {
      const go = () => setVideo(first);
      if (typeof requestIdleCallback === "function") idle = requestIdleCallback(go, { timeout: SETTINGS.hover.clip.warm.idleTimeoutMs });
      else go();
    }, SETTINGS.hover.clip.warm.delayMs);
    return () => {
      clearTimeout(timer);
      if (idle && typeof cancelIdleCallback === "function") cancelIdleCallback(idle);
    };
  }, [first, video]);
  return video;
}

/**
 * Every clip player on the page: the two warm players once started, and a
 * player per goal for any slot they do not serve, each laid over its slot's box.
 * Rendered once, after the cards.
 */
export function ClipStage() {
  const slots = useClipStage((s) => s.slots);
  const seen = useRef(new Map<string, number>());
  const players = stableOrder(stagePlayers(slots), seen.current);
  const warmVideo = useWarmVideo();
  return (
    <div className="clip-stage">
      {/* Separate parents: per-goal players come and go without moving the warm ones. */}
      <div className="clip-stage-own">
        {players.map((p) => (
          <StagePlayer key={p.id} {...p} />
        ))}
      </div>
      {warmVideo ? (
        <div className="clip-stage-warm">
          <WarmPlayer kind="panel" warmVideo={warmVideo} />
          <WarmPlayer kind="hover" warmVideo={warmVideo} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * YouTube URLs for curated highlights, and the loop logic of the hover clip.
 *
 * Real footage only ever appears as a youtube-nocookie embed or a link to
 * youtube.com; nothing is downloaded or re-hosted. Kept free of React so the
 * URL shapes and the loop decision are unit-tested in isolation.
 */
import type { Highlight } from "../bundle/types";

const EMBED = "https://www.youtube-nocookie.com/embed/";
export const EMBED_ORIGIN = "https://www.youtube-nocookie.com";

type ClipFields = Pick<Highlight, "youtube_id" | "start_s"> & { end_s?: number | null };

/** The goal moment on youtube.com, for viewers who want sound, controls or the full match. */
export function youtubeWatchUrl(h: Pick<Highlight, "youtube_id" | "start_s">): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(h.youtube_id)}&t=${h.start_s}s`;
}

/** Clip end in seconds: the curated end_s, else a fixed length after the start. */
export function clipEnd(h: ClipFields, fallbackS: number): number {
  return h.end_s != null && h.end_s > h.start_s ? h.end_s : h.start_s + fallbackS;
}

/**
 * A muted, autoplaying, looping embed trimmed to the goal: bare in a hover
 * preview, with the player's controls (sound, pause, full screen) in the side panel.
 *
 * When the hover preview is handed to the panel on click (SETTINGS.hover.clip.handOff),
 * the preview needs its controls from the start: the parameter cannot change
 * without reloading the player.
 *
 * Browsers only autoplay muted video, hence mute=1 (the panel unmutes it through
 * the API once the viewer has clicked). loop=1 alone does nothing for a single
 * video: YouTube loops a *playlist*, so playlist must repeat the id. That loop
 * restarts from 0 rather than from start, so enablejsapi=1 lets the page seek
 * back to start itself (see loopAction); origin scopes the player's messages.
 */
export function youtubeClipUrl(h: ClipFields, fallbackS: number, origin?: string, controls = false): string {
  const id = encodeURIComponent(h.youtube_id);
  const params = new URLSearchParams({
    start: String(h.start_s),
    end: String(clipEnd(h, fallbackS)),
    autoplay: "1",
    mute: "1",
    loop: "1",
    playlist: h.youtube_id,
    controls: controls ? "1" : "0",
    playsinline: "1",
    modestbranding: "1",
    rel: "0",
    disablekb: controls ? "0" : "1",
    enablejsapi: "1",
  });
  if (origin) params.set("origin", origin);
  return `${EMBED}${id}?${params.toString()}`;
}

/**
 * The video's own poster on YouTube's image host, shown while the player loads.
 * hqdefault exists for every video (maxresdefault does not) and is 4:3 with the
 * 16:9 frame letterboxed inside, so `object-fit: cover` in a 16:9 box crops
 * exactly the black bars away.
 */
export function youtubeThumbnailUrl(h: Pick<Highlight, "youtube_id">): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(h.youtube_id)}/hqdefault.jpg`;
}

/**
 * Hosts the embed reaches before its first video frame, in request order: the
 * player page and its scripts, the poster image, and the player's bootstrap
 * calls. Video segments come from a per-session googlevideo.com shard whose name
 * is not known in advance, so it cannot be warmed. (No doubleclick.net request
 * is made by the nocookie player.)
 */
export const EMBED_WARM_HOSTS = ["https://www.youtube-nocookie.com", "https://i.ytimg.com", "https://www.google.com"] as const;

/** Player state codes in the embed's infoDelivery and onStateChange messages. */
export const PLAYER_ENDED = 0;
export const PLAYER_PLAYING = 1;
export const PLAYER_PAUSED = 2;

export interface PlayerInfo {
  currentTime?: number;
  playerState?: number;
}

/**
 * Whether the hover clip should jump back to its start, given a player update.
 *
 * Seeks when the clip ended, when playback reached the end (minus a margin, since
 * updates arrive a few times a second), or when the native loop restarted the
 * video before the goal moment.
 */
export function loopAction(info: PlayerInfo, start: number, end: number, marginS: number): "seek" | null {
  if (info.playerState === PLAYER_ENDED) return "seek";
  const t = info.currentTime;
  if (t === undefined) return null;
  if (t >= end - marginS || t < start - 1) return "seek";
  return null;
}

/**
 * Fold one player update into what is known so far. infoDelivery messages are
 * deltas: the state and the time often arrive in separate messages.
 */
export function mergePlayerInfo(known: PlayerInfo, update: PlayerInfo): PlayerInfo {
  return {
    currentTime: update.currentTime ?? known.currentTime,
    playerState: update.playerState ?? known.playerState,
  };
}

/**
 * Whether the goal moment is actually on screen: the player is playing and has
 * reached the clip start. Until then the embed shows black, its spinner or a
 * frame from before the seek, so the page keeps it hidden behind the poster.
 */
export function clipOnScreen(info: PlayerInfo, start: number): boolean {
  return info.playerState === PLAYER_PLAYING && info.currentTime !== undefined && info.currentTime >= start;
}

/**
 * Whether the browser refused sound: a player that pauses right after the page
 * unmuted it was stopped by the autoplay policy (unmuting without a user
 * gesture the frame may use), not by the viewer, and should go on muted.
 */
export function soundRefused(info: PlayerInfo, msSinceUnmute: number, windowMs: number): boolean {
  return info.playerState === PLAYER_PAUSED && msSinceUnmute >= 0 && msSinceUnmute < windowMs;
}

/** postMessage payloads understood by the embed's JS API (the protocol iframe_api.js speaks). */
export function playerCommand(func: "seekTo" | "playVideo" | "mute" | "unMute", args: unknown[] = []): string {
  return JSON.stringify({ event: "command", func, args, id: 1, channel: "widget" });
}

export const LISTENING = JSON.stringify({ event: "listening", id: 1, channel: "widget" });

/** Parse a message from the embed; null for anything that is not a player update. */
export function parsePlayerMessage(data: unknown): PlayerInfo | null {
  if (typeof data !== "string") return null;
  try {
    const msg = JSON.parse(data) as { event?: string; info?: unknown };
    if ((msg.event === "infoDelivery" || msg.event === "initialDelivery") && msg.info && typeof msg.info === "object") {
      return msg.info as PlayerInfo;
    }
    if (msg.event === "onStateChange" && typeof msg.info === "number") return { playerState: msg.info };
  } catch {
    return null;
  }
  return null;
}

/**
 * The player's error code, if this message reports one. The owner of a clip can
 * block display on other sites even when the video itself is embeddable (oEmbed
 * still answers 200): the player then loads and reports 150 or 101 instead of
 * playing. 100 means removed or private, 2 and 5 a bad request or player error.
 */
export function playerError(data: unknown): number | null {
  if (typeof data !== "string") return null;
  try {
    const msg = JSON.parse(data) as { event?: string; info?: unknown };
    return msg.event === "onError" && typeof msg.info === "number" ? msg.info : null;
  } catch {
    return null;
  }
}

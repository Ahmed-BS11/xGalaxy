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

/** The side panel's full embed, starting at the goal moment. */
export function youtubeEmbedUrl(h: Pick<Highlight, "youtube_id" | "start_s">): string {
  return `${EMBED}${encodeURIComponent(h.youtube_id)}?start=${h.start_s}`;
}

/** The goal moment on youtube.com, for viewers who want sound, controls or the full match. */
export function youtubeWatchUrl(h: Pick<Highlight, "youtube_id" | "start_s">): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(h.youtube_id)}&t=${h.start_s}s`;
}

/** Clip end in seconds: the curated end_s, else a fixed length after the start. */
export function clipEnd(h: ClipFields, fallbackS: number): number {
  return h.end_s != null && h.end_s > h.start_s ? h.end_s : h.start_s + fallbackS;
}

/**
 * The hover preview: muted, autoplaying, looping, no controls, trimmed to the goal.
 *
 * Browsers only autoplay muted video, hence mute=1. loop=1 alone does nothing for
 * a single video: YouTube loops a *playlist*, so playlist must repeat the id. That
 * loop restarts from 0 rather than from start, so enablejsapi=1 lets the page seek
 * back to start itself (see loopAction); origin scopes the player's messages.
 */
export function youtubeClipUrl(h: ClipFields, fallbackS: number, origin?: string): string {
  const id = encodeURIComponent(h.youtube_id);
  const params = new URLSearchParams({
    start: String(h.start_s),
    end: String(clipEnd(h, fallbackS)),
    autoplay: "1",
    mute: "1",
    loop: "1",
    playlist: h.youtube_id,
    controls: "0",
    playsinline: "1",
    modestbranding: "1",
    rel: "0",
    disablekb: "1",
    enablejsapi: "1",
  });
  if (origin) params.set("origin", origin);
  return `${EMBED}${id}?${params.toString()}`;
}

/** Player state codes in the embed's infoDelivery messages. */
export const PLAYER_ENDED = 0;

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

/** postMessage payloads understood by the embed's JS API (the protocol iframe_api.js speaks). */
export function playerCommand(func: "seekTo" | "playVideo", args: unknown[] = []): string {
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

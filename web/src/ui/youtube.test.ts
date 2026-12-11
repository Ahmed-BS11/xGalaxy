// URL shapes of the curated-clip embeds, the hover clip's loop decision and its reveal.
import { describe, expect, it } from "vitest";
import {
  playerError,
  clipEnd,
  clipOnScreen,
  EMBED_WARM_HOSTS,
  mergePlayerInfo,
  PLAYER_PLAYING,
  youtubeThumbnailUrl,
  loopAction,
  parsePlayerMessage,
  PLAYER_ENDED,
  playerCommand,
  loadClipCommand,
  onClip,
  youtubeWarmUrl,
  PLAYER_PAUSED,
  soundRefused,
  youtubeClipUrl,
  youtubeWatchUrl,
} from "./youtube";

const H = { youtube_id: "abc_DEF-123", start_s: 30, end_s: 42 };

describe("youtube URLs", () => {
  it("gives the side panel player its controls and keyboard, and keeps the trim and loop", () => {
    const url = new URL(youtubeClipUrl(H, 12, "http://localhost:5175", true));
    expect(url.searchParams.get("controls")).toBe("1");
    expect(url.searchParams.get("disablekb")).toBe("0");
    expect(url.searchParams.get("start")).toBe("30");
    expect(url.searchParams.get("mute")).toBe("1");
    expect(url.searchParams.get("enablejsapi")).toBe("1");
  });

  it("links to the goal moment on youtube.com", () => {
    expect(youtubeWatchUrl(H)).toBe("https://www.youtube.com/watch?v=abc_DEF-123&t=30s");
  });

  it("escapes ids", () => {
    expect(youtubeWatchUrl({ youtube_id: "a&b", start_s: 0 })).toBe("https://www.youtube.com/watch?v=a%26b&t=0s");
  });

  it("builds a muted, autoplaying, trimmed loop on the privacy-enhanced host", () => {
    const url = new URL(youtubeClipUrl(H, 12, "http://localhost:5175"));
    expect(url.origin + url.pathname).toBe("https://www.youtube-nocookie.com/embed/abc_DEF-123");
    const p = Object.fromEntries(url.searchParams);
    expect(p).toMatchObject({
      start: "30",
      end: "42",
      autoplay: "1",
      mute: "1",
      loop: "1",
      // A single video loops only as a one-item playlist of itself.
      playlist: "abc_DEF-123",
      controls: "0",
      playsinline: "1",
      enablejsapi: "1",
      origin: "http://localhost:5175",
    });
  });

  it("starts a warm player with its controls choice, muted, without fetching video or trimming", () => {
    const url = new URL(youtubeWarmUrl("abc_DEF-123", "http://localhost:5175", true));
    expect(url.origin + url.pathname).toBe("https://www.youtube-nocookie.com/embed/abc_DEF-123");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ autoplay: "0", mute: "1", controls: "1", enablejsapi: "1" });
    expect(url.searchParams.has("start")).toBe(false);
    expect(new URL(youtubeWarmUrl("x", "http://localhost:5175", false)).searchParams.get("controls")).toBe("0");
  });

  it("switches a warm player to a clip window", () => {
    expect(JSON.parse(loadClipCommand(H, 12))).toMatchObject({
      event: "command",
      func: "loadVideoById",
      args: [{ videoId: "abc_DEF-123", startSeconds: 30, endSeconds: 42 }],
    });
    expect(JSON.parse(loadClipCommand({ youtube_id: "x", start_s: 5 }, 8)).args[0].endSeconds).toBe(13);
  });

  it("trusts a warm player's updates only once they describe the new clip", () => {
    expect(onClip({ videoId: "abc_DEF-123", currentTime: 30.2 }, H, 12)).toBe(true);
    expect(onClip({ videoId: "abc_DEF-123", currentTime: 29.4 }, H, 12)).toBe(true);
    // The previous video, or the same video still at the previous clip's time.
    expect(onClip({ videoId: "other", currentTime: 30.2 }, H, 12)).toBe(false);
    expect(onClip({ videoId: "abc_DEF-123", currentTime: 80 }, H, 12)).toBe(false);
    expect(onClip({ videoId: "abc_DEF-123" }, H, 12)).toBe(false);
  });

  it("falls back to a fixed clip length without end_s", () => {
    expect(clipEnd({ youtube_id: "x", start_s: 30 }, 12)).toBe(42);
    expect(clipEnd({ youtube_id: "x", start_s: 30, end_s: null }, 12)).toBe(42);
    // A bad end (not after the start) is ignored rather than producing an empty clip.
    expect(clipEnd({ youtube_id: "x", start_s: 30, end_s: 30 }, 12)).toBe(42);
    expect(clipEnd(H, 12)).toBe(42);
    expect(new URL(youtubeClipUrl({ youtube_id: "x", start_s: 5 }, 8)).searchParams.get("end")).toBe("13");
    expect(new URL(youtubeClipUrl(H, 12)).searchParams.has("origin")).toBe(false);
  });
});

describe("clip loading", () => {
  it("takes the poster from YouTube's image host, at a size every video has", () => {
    expect(youtubeThumbnailUrl(H)).toBe("https://i.ytimg.com/vi/abc_DEF-123/hqdefault.jpg");
    expect(youtubeThumbnailUrl({ youtube_id: "a/b" })).toBe("https://i.ytimg.com/vi/a%2Fb/hqdefault.jpg");
  });

  it("warms the embed host and the poster host", () => {
    expect(EMBED_WARM_HOSTS).toContain("https://www.youtube-nocookie.com");
    expect(EMBED_WARM_HOSTS).toContain(new URL(youtubeThumbnailUrl(H)).origin);
  });

  it("folds delta updates: a time-only message keeps the last state", () => {
    let known = mergePlayerInfo({}, { playerState: PLAYER_PLAYING });
    known = mergePlayerInfo(known, { currentTime: 30.4 });
    expect(known).toEqual({ playerState: PLAYER_PLAYING, currentTime: 30.4 });
    expect(mergePlayerInfo(known, { playerState: 3 })).toEqual({ playerState: 3, currentTime: 30.4 });
  });

  it("shows the player only once it plays at or past the clip start", () => {
    expect(clipOnScreen({}, 30)).toBe(false);
    // Loaded but not started, buffering, or still before the seek: keep the poster.
    expect(clipOnScreen({ playerState: -1, currentTime: 30 }, 30)).toBe(false);
    expect(clipOnScreen({ playerState: 3, currentTime: 30.5 }, 30)).toBe(false);
    expect(clipOnScreen({ playerState: PLAYER_PLAYING }, 30)).toBe(false);
    expect(clipOnScreen({ playerState: PLAYER_PLAYING, currentTime: 0.3 }, 30)).toBe(false);
    expect(clipOnScreen({ playerState: PLAYER_PLAYING, currentTime: 30 }, 30)).toBe(true);
    expect(clipOnScreen({ playerState: PLAYER_PLAYING, currentTime: 0 }, 0)).toBe(true);
  });
});

describe("clip loop", () => {
  it("seeks back at the end, when ended, and when the native loop restarts at 0", () => {
    expect(loopAction({ currentTime: 35 }, 30, 42, 0.4)).toBeNull();
    expect(loopAction({ currentTime: 41.7 }, 30, 42, 0.4)).toBe("seek");
    expect(loopAction({ playerState: PLAYER_ENDED }, 30, 42, 0.4)).toBe("seek");
    expect(loopAction({ currentTime: 0.2 }, 30, 42, 0.4)).toBe("seek");
    // Just before the start (seek landed on a keyframe) is not a restart.
    expect(loopAction({ currentTime: 29.5 }, 30, 42, 0.4)).toBeNull();
    expect(loopAction({ playerState: 1 }, 30, 42, 0.4)).toBeNull();
  });

  it("parses player messages and ignores everything else", () => {
    expect(parsePlayerMessage('{"event":"infoDelivery","info":{"currentTime":31.2}}')).toEqual({ currentTime: 31.2 });
    expect(parsePlayerMessage('{"event":"onStateChange","info":0}')).toEqual({ playerState: 0 });
    // A warm player reports which video it switched to.
    expect(parsePlayerMessage('{"event":"infoDelivery","info":{"currentTime":3,"videoData":{"video_id":"v1"},"muted":true}}')).toEqual({
      currentTime: 3,
      videoId: "v1",
    });
    expect(parsePlayerMessage('{"event":"onReady"}')).toBeNull();
    expect(parsePlayerMessage("not json")).toBeNull();
    expect(parsePlayerMessage({ event: "infoDelivery" })).toBeNull();
  });

  it("speaks the embed's command protocol", () => {
    expect(JSON.parse(playerCommand("seekTo", [30, true]))).toMatchObject({ event: "command", func: "seekTo", args: [30, true] });
    expect(JSON.parse(playerCommand("unMute"))).toMatchObject({ event: "command", func: "unMute", args: [] });
  });

  it("takes a pause right after unmuting as the browser refusing sound", () => {
    const playing = { playerState: PLAYER_PLAYING };
    const paused = { playerState: PLAYER_PAUSED };
    expect(soundRefused(playing, paused, 300, 1500)).toBe(true);
    // Later, or without an unmute, a pause is the viewer's.
    expect(soundRefused(playing, paused, 2000, 1500)).toBe(false);
    expect(soundRefused(playing, paused, Number.POSITIVE_INFINITY, 1500)).toBe(false);
    // A clip already waiting paused at its start that reports so again.
    expect(soundRefused(paused, paused, 300, 1500)).toBe(false);
    expect(soundRefused(playing, playing, 300, 1500)).toBe(false);
    expect(soundRefused(playing, { currentTime: 31 }, 300, 1500)).toBe(false);
  });
});

describe("player errors", () => {
  it("reads the error code of an onError message and ignores everything else", () => {
    expect(playerError(JSON.stringify({ event: "onError", info: 150, channel: "widget", id: 1 }))).toBe(150);
    expect(playerError(JSON.stringify({ event: "onError", info: 101 }))).toBe(101);
    expect(playerError(JSON.stringify({ event: "infoDelivery", info: { currentTime: 3 } }))).toBeNull();
    expect(playerError(JSON.stringify({ event: "onError", info: "150" }))).toBeNull();
    expect(playerError("not json")).toBeNull();
    expect(playerError({ event: "onError", info: 150 })).toBeNull();
  });
});

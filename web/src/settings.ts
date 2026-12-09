/**
 * Every tunable number of the site in one place.
 *
 * The pipeline keeps its thresholds in configs/default.yaml; the frontend's
 * equivalents live here (and in Vite env vars where a deploy may override them),
 * so components never carry magic numbers of their own.
 */

/** Where the bundle lives. Defaults to `<base>data/`; e2e and local runs may point elsewhere. */
export const DATA_URL: string = import.meta.env.VITE_DATA_URL ?? `${import.meta.env.BASE_URL}data/`;

/** Browser embedding model; the same weights as the pipeline's search vectors. */
export const SEARCH_MODEL_ID = "Xenova/jina-embeddings-v2-base-en";
/**
 * ONNX weight variant for the in-browser search model. One switch: q4f16 is the
 * smallest download, fp16 the closest to the pipeline's float vectors.
 */
export const SEARCH_MODEL_DTYPE: "q4f16" | "fp16" | "q8" | "fp32" =
  (import.meta.env.VITE_SEARCH_MODEL_DTYPE as "q4f16" | "fp16" | "q8" | "fp32" | undefined) ?? "q4f16";

export const SETTINGS = {
  bundle: {
    /** Goal shards kept in memory (~370 kB of JSON each on the full data). */
    shardCacheSize: 8,
  },
  replay: {
    /** Chain animation length: about 2 s, short enough for a hover preview. */
    durationMs: 2200,
    /** Share of the timeline spent drawing the chain; the rest fades in the freeze frame. */
    chainEnd: 0.82,
    /** Real-time gaps between steps are clamped to this range (s) before spacing them. */
    minStepS: 0.6,
    maxStepS: 3,
    /** Timeline weight of the goal shot itself (s). */
    shotStepS: 1.2,
    /** Pause at the end of a loop before restarting (ms). */
    loopPauseMs: 1400,
  },
  stars: {
    /** Point size in pixels at distance 100 for a size-1, brightness-1 star. */
    baseSizePx: 7,
    /** Largest point sprite (px at device pixel ratio 1), so close stars stay stars, not blobs. */
    maxSizePx: 30,
    /**
     * Goals with a curated clip are a few dozen among thousands: they never shrink
     * below this sprite size (px), so they stay findable from anywhere, and their
     * ring pulses outward this many times a second.
     */
    clipMinSizePx: 9,
    clipPulseHz: 0.7,
    /** Alpha multiplier of stars that fail the filters or the search. */
    dimAlpha: 0.1,
    /** Raycast threshold in world units (sky radius is 100). */
    pickThreshold: 1.6,
    /** Background stars, purely decorative. */
    backgroundCount: 4000,
    backgroundRadius: 900,
  },
  camera: {
    fov: 55,
    /**
     * The home view fits homeMargin x the sphere holding homeQuantile of the stars:
     * on the full data ~93% of goals lie within r = 31 and the penalty constellations
     * near r = 95, so fitting all of them would leave the core a speck.
     */
    homeQuantile: 0.9,
    homeMargin: 1.8,
    /** Distance kept from a star after clicking it. */
    focusDistance: 22,
    /** Framing a result set fits this share of it, so a few outliers do not zoom out to the whole sky. */
    frameQuantile: 0.8,
    tweenMs: 900,
  },
  labels: {
    /** Constellation names are fully opaque nearer than this and invisible beyond fadeFar. */
    fadeNear: 90,
    fadeFar: 320,
    /** Extra spacing (px) kept between labels when decluttering. */
    padPx: 10,
  },
  bloom: {
    intensity: 0.9,
    luminanceThreshold: 0.15,
    luminanceSmoothing: 0.4,
  },
  search: {
    /** Results returned by a query. */
    topK: 60,
  },
  hover: {
    /** Delay before the hover card opens, so sweeping the mouse does not fetch every shard. */
    delayMs: 60,
    /**
     * Rest time before a goal's real clip is embedded: an iframe is a full player
     * page, so a cursor sweeping across the sky must never create one.
     */
    clipDelayMs: 350,
    clip: {
      /** Clip length (s) when the curation gives no end_s. */
      fallbackS: 12,
      /** Seek back this long (s) before the end: player time updates arrive ~4 times a second. */
      loopMarginS: 0.4,
      /** Interval (ms) of the player-API handshake until the embed answers. */
      handshakeMs: 250,
    },
  },
  dev: {
    /** Upper bound of the `?stress=N` synthetic point count. */
    maxStressPoints: 200_000,
  },
} as const;

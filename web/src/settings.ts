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

/** World units per bundle unit (see SETTINGS.world.scale). */
const WORLD_SCALE = 8;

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
  world: {
    /**
     * The bundle's sky has radius 100; the scene multiplies every position by this,
     * so neighbouring goals are tens of units apart and flying past one feels like
     * passing a star rather than nudging a dot. Only the frontend scales: the
     * bundle contract is unchanged.
     */
    scale: WORLD_SCALE,
  },
  stars: {
    /** Point size in pixels at distance sizeRefDistance for a size-1, brightness-1 star. */
    baseSizePx: 7,
    /** Distance (world units) at which a star is drawn baseSizePx wide; closer stars grow. */
    sizeRefDistance: 400,
    /** Smallest point sprite (px), so far stars stay visible instead of vanishing. */
    minSizePx: 1.8,
    /** Largest point sprite (px at device pixel ratio 1): a star flown right past stays a star, not a disc. */
    maxSizePx: 44,
    /** Alpha multiplier of stars that fail the filters or the search. */
    dimAlpha: 0.1,
    /**
     * Depth fade: stars keep full alpha up to fadeNear, then fade toward fadeMin at
     * fadeFar (world units), so distant regions read as haze, not as a wall of points.
     */
    fadeNear: 1400,
    fadeFar: 6000,
    fadeMin: 0.35,
    /** Raycast threshold in world units: the same share of the star spacing as before scaling. */
    pickThreshold: 1.6 * WORLD_SCALE,
    /** Far background stars, purely decorative; they ride with the camera so they are never reached. */
    backgroundCount: 4000,
    backgroundRadius: 30_000,
  },
  dust: {
    /**
     * Wrapping layers of faint dust around the camera: the only thing near you in
     * empty space, so they show motion and speed. Each layer is a box of `box` world
     * units tiled infinitely; the nearer, denser layer gives the strongest parallax.
     */
    layers: [
      { count: 2600, box: 420, sizePx: 1.6, alpha: 0.55 },
      { count: 2200, box: 2400, sizePx: 1.3, alpha: 0.4 },
    ],
  },
  flight: {
    /** Default cruise speed (world units/s): the dense core is about 500 units across. */
    cruiseSpeed: 90,
    /** Wheel range of the cruise speed, and the factor of one wheel notch. */
    minSpeed: 6,
    maxSpeed: 3000,
    wheelStep: 1.2,
    /** Velocity response while thrusting (1/s): about 0.3 s to reach cruise. */
    accelRate: 3.2,
    /** Velocity decay with no key held (1/s): a slower glide to a stop. */
    glideRate: 1.6,
    /** Shift multiplies the speed by up to boostFactor, ramping in at boostRate (1/s). */
    boostFactor: 7,
    boostRate: 1.8,
    /** Mouse look: radians per pixel, and how fast the view catches up with the mouse (1/s). */
    lookSensitivity: 0.0024,
    lookRate: 16,
    /** Pointer travel (px) that turns a press into a drag-look instead of a click. */
    dragThresholdPx: 4,
    /** Two-finger pinch: world units moved per pixel of spread change, times the cruise ratio. */
    pinchUnitsPerPx: 2.2,
    /** Reticle picking while the mouse is locked runs every this many frames. */
    reticlePickEvery: 3,
  },
  camera: {
    fov: 60,
    near: 0.5,
    /** Far enough for the background shell; depth precision does not matter for additive points. */
    far: 60_000,
    /**
     * The home view fits homeMargin x the sphere holding homeQuantile of the stars:
     * on the full data ~93% of goals lie within r = 31 (x scale) and the penalty
     * constellations near r = 95, so fitting all of them would leave the core a speck.
     */
    homeQuantile: 0.9,
    homeMargin: 1.5,
    /** Distance kept from a star after flying to it. */
    focusDistance: 110,
    /** Framing a result set fits this share of it, so a few outliers do not zoom out to the whole sky. */
    frameQuantile: 0.8,
    /** Fly-to duration bounds (ms); it grows with the log of the distance in between. */
    flyMinMs: 900,
    flyMaxMs: 2600,
  },
  labels: {
    /** Constellation names are fully opaque nearer than this and invisible beyond fadeFar. */
    fadeNear: 900,
    fadeFar: 2800,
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
  },
  dev: {
    /** Upper bound of the `?stress=N` synthetic point count. */
    maxStressPoints: 200_000,
  },
} as const;

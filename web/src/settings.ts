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
const WORLD_SCALE = 40;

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
     * The bundle's sky has radius 100; the scene multiplies every position by this.
     * The dense core holds ~10k goals within r = 31, a mean spacing of ~2.3 bundle
     * units, so at x40 neighbours are ~90 world units apart: several star widths of
     * empty space between them, and flying past one feels like passing a star
     * rather than nudging a dot. Only the frontend scales: the bundle contract is
     * unchanged.
     */
    scale: WORLD_SCALE,
    /**
     * Constellations move toward the centre: each centroid c goes to c * factor and
     * its members keep their offsets, so shapes are unchanged while the gaps between
     * constellations shrink (factor 0.7: median centroid distance 3180 -> ~2220
     * world units on the full data), so flying from one to the next is shorter.
     * Field stars move with the member stars around them, weighted by
     * 1 / distance^fieldPower, so they stay between their neighbours.
     */
    clusterPull: { factor: 0.7, fieldPower: 3 },
  },
  stars: {
    /** Point size in pixels at distance sizeRefDistance for a size-1, brightness-1 star. */
    baseSizePx: 8,
    /** Distance (world units) at which a star is drawn baseSizePx wide; it grows as 1 / distance nearer. */
    sizeRefDistance: 350,
    /**
     * Nearer than this (world units) a star grows as 1 / distance^2, so the star you
     * approach swells into a large glowing disc while the rest of the sky stays
     * points: within a cluster neighbours are only ~9 units apart, so growing every
     * star that fast at mid range would merge clusters into blobs.
     */
    swellDistance: 200,
    /**
     * Sprites growing from swellDimPx[0] to swellDimPx[1] px lose up to swellDim of
     * their alpha: a large disc stays a soft glow instead of saturating bloom.
     */
    swellDim: 0.5,
    swellDimPx: [24, 160],
    /**
     * Sprites growing from discPx[0] to discPx[1] px change from a glow to a ball: a
     * solid core of radius discCore (share of the sprite) in the star's own colour,
     * crisp-edged, inside a short soft rim of strength discRim. Far stars keep the glow,
     * which reads better at a few pixels.
     */
    discPx: [14, 48],
    discCore: 0.42,
    discRim: 0.4,
    /** Smallest point sprite (px), so far stars stay visible instead of vanishing. */
    minSizePx: 2,
    /** Largest point sprite (px at device pixel ratio 1): the disc a star becomes when flown right up to. */
    maxSizePx: 200,
    /**
     * Marked clip stars (see clipMarkMaxShare) never shrink below this sprite size
     * (px), so they stay findable from anywhere, and their ring pulses outward this
     * many times a second.
     */
    clipMinSizePx: 9,
    clipPulseHz: 0.7,
    /**
     * Clip stars are marked only while at most this share of goals has a clip: past
     * it the markers would cover most of the sky and hide the cluster colours, and
     * the exception (no clip) is what is left to find.
     */
    clipMarkMaxShare: 0.25,
    /**
     * Goals from these competitions are drawn size x larger and brightness brighter
     * (capped at 1), stacking with the bundle's knockout and final sizes, so a World
     * Cup final goal is the biggest star; about one star in ten on the full data.
     */
    marquee: {
      competitions: ["FIFA World Cup", "Champions League", "UEFA Euro", "Copa America"],
      size: 1.35,
      brightness: 0.25,
    },
    /** Alpha multiplier of stars that fail the filters or the search. */
    dimAlpha: 0.1,
    /**
     * Depth fade: stars keep full alpha up to fadeNear, then fade toward fadeMin at
     * fadeFar (world units), so distant regions read as haze, not as a wall of points.
     */
    fadeNear: 6000,
    fadeFar: 26_000,
    fadeMin: 0.35,
    /**
     * Raycast threshold in world units: it only gathers candidate stars near the
     * ray, which are then ranked on screen (scene/pick.ts). It must reach the edge
     * of the largest sprite: maxSizePx / 2 at depth d is ~0.13 d units on a 900 px
     * tall view, under 64 up to d ~ 500, where sprites are already small.
     */
    pickThreshold: 1.6 * WORLD_SCALE,
    /**
     * The pointer is on a star within its drawn sprite, or within this radius (CSS
     * px) of its centre for sprites smaller than that, so a 2 px far star is still
     * an easy target; about the reach the world-space threshold gave stars across
     * the home view.
     */
    pickMinPx: 8,
    /** Far background stars, purely decorative; they ride with the camera so they are never reached. */
    backgroundCount: 4000,
    backgroundRadius: 150_000,
  },
  dust: {
    /**
     * Wrapping layers of faint dust around the camera: the only thing near you in
     * empty space, so they show motion and speed. Each layer is a box of `box` world
     * units tiled infinitely; the nearer, denser layer gives the strongest parallax.
     */
    layers: [
      { count: 2600, box: 420, sizePx: 1.6, alpha: 0.55 },
      { count: 2200, box: 4000, sizePx: 1.3, alpha: 0.4 },
    ],
  },
  flight: {
    /**
     * Default cruise speed (world units/s): under two neighbour spacings a second, so
     * stars drift past slowly enough to read; the core (~2500 units across) is a
     * boosted glide of a few seconds.
     */
    cruiseSpeed: 160,
    /** Range of the cruise speed, and the factor of one + / - press. */
    minSpeed: 10,
    maxSpeed: 15_000,
    cruiseStep: 1.25,
    /**
     * One wheel notch kicks the camera along the view at this many times the cruise
     * speed; the glide then carries it cruise x wheelImpulse / glideRate (100 units at
     * the default cruise) and stops: the same hop as before the glide was shortened,
     * delivered in half the time.
     */
    wheelImpulse: 2,
    /**
     * Holding the left button this long (ms) without dragging thrusts forward; a
     * shorter press is a click. Unhurried clicks, and touchpad clicks, often last
     * 150-220 ms, so a shorter delay turned them into a nudge forward.
     */
    holdThrustMs: 250,
    /** Velocity response while thrusting (1/s): about 0.3 s to reach cruise. */
    accelRate: 3.2,
    /**
     * Velocity decay with no key held (1/s). Equal to accelRate: releasing W at cruise
     * coasts cruise / glideRate = 50 units and falls under 5% speed in ~0.95 s, an
     * ease-out rather than a dead stop, but not a drift that outlasts the key press.
     */
    glideRate: 3.2,
    /** Shift multiplies the speed by up to boostFactor, ramping in at boostRate (1/s). */
    boostFactor: 7,
    boostRate: 1.8,
    /**
     * Mouse look: radians per pixel (a 750 px drag turns ~180 degrees), and how fast
     * the view catches up with the mouse (1/s): quick enough to steer while flying,
     * with just enough smoothing to hide mouse jitter.
     */
    lookSensitivity: 0.0042,
    lookRate: 30,
    /**
     * A click-drag grabs the sky: the stars under the cursor follow it, as when
     * dragging a map, which is what a pointer on a canvas leads people to expect.
     * Mouse lock (L) and steering while holding the button to fly keep the
     * first-person sign: there the mouse is the head, not a hand on the sky.
     */
    dragGrabsSky: true,
    /** Pointer travel (px) that turns a press into a drag-look instead of a click. */
    dragThresholdPx: 4,
    /** Two-finger pinch: world units moved per pixel of spread change, times the cruise ratio. */
    pinchUnitsPerPx: 8,
    /** Reticle picking while the mouse is locked runs every this many frames. */
    reticlePickEvery: 3,
  },
  camera: {
    fov: 60,
    near: 1,
    /** Far enough for the background shell; depth precision does not matter for additive points. */
    far: 300_000,
    /**
     * The home view fits homeMargin x the sphere holding homeQuantile of the stars:
     * on the full data ~93% of goals lie within r = 31 (x scale) and the penalty
     * constellations near r = 95, so fitting all of them would leave the core a speck.
     */
    homeQuantile: 0.9,
    homeMargin: 1.25,
    /**
     * Selecting a star flies toward it along the current line of sight and stops
     * focusDistance away; if the camera is already that close it moves in by
     * focusCloser of the gap instead of backing off, never nearer than focusMin.
     */
    focusDistance: 160,
    focusCloser: 0.6,
    focusMin: 50,
    /** Framing a result set fits this share of it, so a few outliers do not zoom out to the whole sky. */
    frameQuantile: 0.8,
    /** Fly-to duration bounds (ms); it grows with the log of the distance in between. */
    flyMinMs: 900,
    flyMaxMs: 3200,
  },
  labels: {
    /** Constellation names are fully opaque nearer than this and invisible beyond fadeFar. */
    fadeNear: 4500,
    fadeFar: 14_000,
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
    /** Result rows rendered in the list (the stars of all results stay lit). */
    resultsShown: 30,
    /** Name and constellation suggestions shown while typing. */
    maxSuggestions: 8,
    /**
     * Short names for players ("messi", "cristiano ronaldo"), derived in the
     * browser from the full registered names in names.json. An alias names the
     * player with the most goals among every player whose name has it, and only
     * when that lead is clear.
     */
    alias: {
      /** Shortest single-word alias, so initials and short particles never match. */
      minLength: 4,
      /** The leader needs this many times the goals of the runner-up. */
      dominance: 3,
      /** The leader needs at least this many goals. */
      minGoals: 3,
    },
    /**
     * Load the embedding model in the background once the sky is up, so a typed
     * query is ranked by meaning without a wait. Off on data-saver and slow
     * connections, where it loads on the first search focus instead.
     */
    prefetch: {
      enabled: true,
      /** Wait (ms) after the bundle loads before asking for an idle moment. */
      idleDelayMs: 4000,
      /** Longest wait (ms) for that idle moment. */
      idleTimeoutMs: 5000,
      /** navigator.connection.effectiveType values treated as slow. */
      slowConnections: ["slow-2g", "2g", "3g"],
    },
  },
  filters: {
    /** Options rendered in a filter's list at once; typing narrows the rest. */
    maxOptions: 60,
  },
  technique: {
    /**
     * Picking a technique frames only the constellation holding the most of its
     * lit goals when that constellation holds at least this share of them, so the
     * camera lands beside the cluster instead of backing out over strays; below
     * it (a technique spread over the sky) every lit goal is framed.
     */
    focusMinShare: 0.5,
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
      /**
       * The panel player stays hidden behind its poster until it plays the goal;
       * past this wait (ms) it is shown anyway, so a player that cannot autoplay
       * can still be started from its own controls.
       */
      revealTimeoutMs: 8000,
      /**
       * A panel player that pauses within this long (ms) of being unmuted was
       * stopped by the browser's autoplay policy, not by the viewer: it is muted
       * and resumed. Unmute takes effect within a few player updates (~0.25 s).
       */
      soundCheckMs: 1500,
      warm: {
        /**
         * Start one warm player per slot kind (hover card, panel) on an idle
         * moment, and switch each goal into it: a new player spends 1-1.5 s on its
         * page and scripts before it asks for video. false: a new player per goal.
         */
        enabled: true,
        /** Wait (ms) after highlights load before warming, so the sky's first frames and shards come first. */
        delayMs: 1500,
        /** Longest wait (ms) for an idle moment after that delay. */
        idleTimeoutMs: 3000,
        /**
         * While a preview plays and the panel is closed, the warm panel player
         * loads the same clip hidden and pauses at its start, so a click plays
         * sooner (median 0.6 s instead of 1.0 s). Costs a second copy of the
         * clip's first seconds per preview rested on (~1.3 MB median; the paused
         * player keeps buffering ahead).
         */
        prebuffer: true,
        /** Size (px) of the spot a warm player waits in, transparent: about the panel's video box, so the quality picked fits. */
        parkSizePx: { width: 444, height: 250 },
      },
      /** Re-warm the embed hosts after this long (ms): browsers drop an unused preconnected socket after ~10 s. */
      warmTtlMs: 10_000,
    },
  },
  dev: {
    /** Upper bound of the `?stress=N` synthetic point count. */
    maxStressPoints: 200_000,
  },
} as const;

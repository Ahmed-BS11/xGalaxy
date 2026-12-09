/**
 * Typed loader for the static web bundle (docs/bundle_contract.md).
 *
 * The site has no backend: everything it shows comes from these files. The
 * manifest is fetched uncached and every other URL carries `?v={version}`, so
 * a new export never mixes with a cached old one. Initial files are decoded
 * into typed arrays once; goal shards, search vectors and highlights load on
 * demand and are memoized (shards in an LRU cache).
 */
import { LruCache } from "./lru";
import {
  BRIGHTNESS_SCALE,
  CONTRACT_VERSION,
  INITIAL_FILES,
  LAZY_FILES,
  SIZE_SCALE,
  shardPath,
  type GoalDetail,
  type GoalShard,
  type Highlight,
  type Highlights,
  type Manifest,
  type Meta,
  type Names,
  type Neighbors,
  type SearchIds,
  type SearchScale,
} from "./types";

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export class BundleError extends Error {
  override name = "BundleError";
}

/** Everything needed for the first frame: positions, star attributes, filters, chips. */
export interface InitialBundle {
  manifest: Manifest;
  /** Float32 x,y,z per row. */
  positions: Float32Array;
  /** Uint16 cluster id per row; NOISE_CLUSTER for field stars. */
  cluster: Uint16Array;
  /** Brightness in [0, 1] per row (1 - xG, clipped). */
  brightness: Float32Array;
  /** Size multiplier per row (1 = normal star). */
  size: Float32Array;
  meta: Meta;
  neighbors: Neighbors;
  names: Names;
}

/** Dequantization-ready search vectors: cosine(u, j) ~= scales[j] * dot(u, vectors[j]). */
export interface SearchIndex {
  model: string;
  dim: number;
  n: number;
  vectors: Int8Array;
  scales: Float32Array;
  /** Bundle row of each vector. */
  rows: Int32Array;
}

export interface BundleClientOptions {
  fetcher?: Fetcher;
  /** Goal shards kept in memory. */
  shardCacheSize?: number;
}

const DEFAULT_SHARD_CACHE = 8;

export class BundleClient {
  readonly baseUrl: string;
  private readonly fetcher: Fetcher;
  private manifestPromise: Promise<Manifest> | null = null;
  private readonly shards: LruCache<number, GoalShard>;
  private readonly inflight = new Map<number, Promise<GoalShard>>();
  private searchPromise: Promise<SearchIndex> | null = null;
  private highlightsPromise: Promise<Map<number, Highlight>> | null = null;

  constructor(baseUrl: string, options: BundleClientOptions = {}) {
    this.baseUrl = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
    // Bind so window.fetch keeps its `this` when stored on the instance.
    this.fetcher = options.fetcher ?? ((url, init) => fetch(url, init));
    this.shards = new LruCache(options.shardCacheSize ?? DEFAULT_SHARD_CACHE);
  }

  manifest(): Promise<Manifest> {
    this.manifestPromise ??= (async () => {
      const res = await this.get(`${this.baseUrl}manifest.json`, { cache: "no-cache" });
      const manifest = (await res.json()) as Manifest;
      if (manifest.contract !== CONTRACT_VERSION) {
        throw new BundleError(
          `bundle contract ${manifest.contract} does not match the site's contract ${CONTRACT_VERSION}`,
        );
      }
      return manifest;
    })();
    return this.manifestPromise;
  }

  async loadInitial(): Promise<InitialBundle> {
    const manifest = await this.manifest();
    const [points, attrs, meta, neighbors, names] = await Promise.all([
      this.buffer(INITIAL_FILES.points),
      this.buffer(INITIAL_FILES.attrs),
      this.json<Meta>(INITIAL_FILES.meta),
      this.json<Neighbors>(INITIAL_FILES.neighbors),
      this.json<Names>(INITIAL_FILES.names),
    ]);
    const n = manifest.n_goals;
    if (meta.n_goals !== n || meta.goal_ids.length !== n) {
      throw new BundleError(`meta.json has ${meta.n_goals} goals, manifest says ${n}`);
    }
    if (points.byteLength !== n * 3 * 4) {
      throw new BundleError(`points.bin is ${points.byteLength} bytes, expected ${n * 12}`);
    }
    if (attrs.byteLength !== n * 4) {
      throw new BundleError(`attrs.bin is ${attrs.byteLength} bytes, expected ${n * 4}`);
    }
    return { manifest, positions: new Float32Array(points), ...decodeAttrs(attrs, n), meta, neighbors, names };
  }

  /** Shard index holding a row. */
  async shardOf(row: number): Promise<number> {
    const manifest = await this.manifest();
    return Math.floor(row / manifest.goal_shard_size);
  }

  /** Load (or reuse) the shard holding `row`, without waiting for a goal from it. */
  async prefetch(row: number): Promise<void> {
    await this.shard(await this.shardOf(row));
  }

  async goal(row: number): Promise<GoalDetail> {
    const manifest = await this.manifest();
    if (!Number.isInteger(row) || row < 0 || row >= manifest.n_goals) {
      throw new BundleError(`row ${row} is outside [0, ${manifest.n_goals})`);
    }
    const shard = await this.shard(Math.floor(row / manifest.goal_shard_size));
    const goal = shard.goals[row - shard.rows[0]];
    if (!goal || goal.row !== row) throw new BundleError(`row ${row} missing from shard ${shard.shard}`);
    return goal;
  }

  /** Synchronous peek for render paths; undefined until the shard has loaded. */
  cachedGoal(row: number, shardSize: number): GoalDetail | undefined {
    const shard = this.shards.get(Math.floor(row / shardSize));
    return shard?.goals[row - shard.rows[0]];
  }

  cachedShards(): number[] {
    return this.shards.keys();
  }

  private shard(index: number): Promise<GoalShard> {
    const cached = this.shards.get(index);
    if (cached) return Promise.resolve(cached);
    const pending = this.inflight.get(index);
    if (pending) return pending;
    const promise = this.json<GoalShard>(shardPath(index))
      .then((shard) => {
        this.shards.set(index, shard);
        return shard;
      })
      .finally(() => this.inflight.delete(index));
    this.inflight.set(index, promise);
    return promise;
  }

  search(): Promise<SearchIndex> {
    this.searchPromise ??= (async () => {
      const [vectors, scale, ids] = await Promise.all([
        this.buffer(LAZY_FILES.searchVectors),
        this.json<SearchScale>(LAZY_FILES.searchScale),
        this.json<SearchIds>(LAZY_FILES.searchIds),
      ]);
      if (vectors.byteLength !== scale.n * scale.dim) {
        throw new BundleError(`search vectors are ${vectors.byteLength} bytes, expected ${scale.n * scale.dim}`);
      }
      if (scale.scales.length !== scale.n || ids.rows.length !== scale.n) {
        throw new BundleError("search scale/ids lengths do not match the vector count");
      }
      return {
        model: scale.model,
        dim: scale.dim,
        n: scale.n,
        vectors: new Int8Array(vectors),
        scales: Float32Array.from(scale.scales),
        rows: Int32Array.from(ids.rows),
      };
    })();
    // A failed fetch should be retryable on the next focus, not cached forever.
    this.searchPromise.catch(() => {
      this.searchPromise = null;
    });
    return this.searchPromise;
  }

  /** Highlights keyed by row. */
  highlights(): Promise<Map<number, Highlight>> {
    this.highlightsPromise ??= this.json<Highlights>(LAZY_FILES.highlights).then(
      (h) => new Map(h.highlights.map((x) => [x.row, x])),
    );
    this.highlightsPromise.catch(() => {
      this.highlightsPromise = null;
    });
    return this.highlightsPromise;
  }

  async url(path: string): Promise<string> {
    const manifest = await this.manifest();
    return `${this.baseUrl}${path}?v=${manifest.version}`;
  }

  private async get(url: string, init?: RequestInit): Promise<Response> {
    const res = await this.fetcher(url, init);
    if (!res.ok) throw new BundleError(`GET ${url} failed: ${res.status}`);
    return res;
  }

  private async json<T>(path: string): Promise<T> {
    const res = await this.get(await this.url(path));
    return (await res.json()) as T;
  }

  private async buffer(path: string): Promise<ArrayBuffer> {
    const res = await this.get(await this.url(path));
    return res.arrayBuffer();
  }
}

/** Split attrs.bin into its three blocks (Uint16 cluster, then Uint8 brightness and size). */
export function decodeAttrs(
  buf: ArrayBuffer,
  n: number,
): { cluster: Uint16Array; brightness: Float32Array; size: Float32Array } {
  // Copy the Uint16 block: a view needs 2-byte alignment and its own buffer keeps it simple.
  const cluster = new Uint16Array(buf.slice(0, 2 * n));
  const b = new Uint8Array(buf, 2 * n, n);
  const s = new Uint8Array(buf, 3 * n, n);
  const brightness = new Float32Array(n);
  const size = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    brightness[i] = (b[i] ?? 0) / BRIGHTNESS_SCALE;
    size[i] = (s[i] ?? 0) / SIZE_SCALE;
  }
  return { cluster, brightness, size };
}
